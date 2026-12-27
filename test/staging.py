"""Opt-in container lifecycle check. Uses a new target, private network and disposable files."""

import os
import pathlib
import secrets
import subprocess
import tempfile
import time
from contextlib import ExitStack

from pathlib import Path


def docker(*args, data=None):
    return subprocess.run(['docker', *args], input=data, text=True, capture_output=True, check=True).stdout.strip()


def main():
    name='panel-test-'+secrets.token_hex(8)
    panel=os.environ.get('AUTHELIA_ADMIN_IMAGE','authelia-admin:0.1.0')
    control_image=os.environ.get('AUTHELIA_CONTROL_IMAGE',panel)
    socket='/var/run/docker.sock'
    with ExitStack() as stack:
        root=Path(stack.enter_context(tempfile.TemporaryDirectory(prefix='panel-staging-')))
        for directory in ['secrets','state','config']:
            (root/directory).mkdir(mode=0o700)
        for key in ['storage_key','control','panel_password']:
            (root/'secrets'/key).write_text(secrets.token_hex(32))
        digest=subprocess.check_output(['node','-e',"console.log(require('bcryptjs').hashSync(require('crypto').randomBytes(32).toString('hex'),12))"],text=True).strip()
        (root/'config'/'accounts.yml').write_text(f'''users:
  demo:
    disabled: true
    displayname: Test Operator
    email: demo@example.org
    password: '{digest}'
''')
        (root/'config'/'configuration.yml').write_text(f"""
theme: dark
ntp:
  disable_startup_check: true
authentication_backend:
  file:
    path: /config/accounts.yml
access_control:
  default_policy: deny
  rules:
    - domain: wiki.example.org
      policy: one_factor
identity_validation:
  reset_password:
    jwt_secret: {secrets.token_hex(32)}
storage:
  encryption_key: {secrets.token_hex(32)}
  local:
    path: /config/store.db
notifier:
  filesystem:
    filename: /config/out
session:
  secret: {secrets.token_hex(32)}
  cookies:
    - domain: example.org
      authelia_url: https://auth.example.org
""")
        if not os.getuid():
            for f in [root,*root.rglob('*')]:
                os.chown(f,1000,1000)
        uid=os.getuid() or 1000
        gid=os.getgid() or 1000
        docker('network','create','--internal',name)
        stack.callback(docker,'network','rm',name)
        def run(role,*args):
            container=name+'-'+role
            docker('run','-d','--read-only','--security-opt=no-new-privileges','--cap-drop=ALL','--name',container,'--user',f'{uid}:{gid}','--network',name,'--tmpfs','/tmp:rw,noexec,size=32m,mode=1777',*args)
            stack.callback(docker,'rm','-f',container)
            return container
        bind=f'{root}/config:/config'
        token=f'{root}/secrets/control:/run/secrets/control:ro'
        target=run('fixture','--no-healthcheck','-v',bind,panel,'authelia','--config','/config/configuration.yml')
        if not docker('inspect','--format','{{.State.Running}}',target)=='true':
            raise RuntimeError('Test target failed startup')
        control=run('control','-v',token,'-v',socket+':/var/run/docker.sock:ro','--group-add',str(os.stat(socket).st_gid),'-e','TARGET='+target,'--no-healthcheck',control_image,'node','server/proxy.js')
        web=run('web','-v',bind,'-v',token,'-v',f'{root}/state:/state','-v',f'{root}/secrets/storage_key:/run/secrets/storage_key:ro','-v',f'{root}/secrets/panel_password:/run/secrets/panel_password:ro','-e','PASSWORD_FILE=/run/secrets/panel_password','-e','ORIGIN=http://127.0.0.1:8080','-e',f'CONTROL_URL=http://{control}:8081','-e',f'READINESS_URL=http://{target}:9091/api/health',panel)
        time.sleep(2)
        for container in [target,control,web]:
            if docker('inspect','--format','{{.State.Running}}',container)!='true':
                raise RuntimeError(docker('logs',container)[-1000:])
        for restore in [False,True]:
            if restore:
                time.sleep(61)
            result=docker('exec','-i','-e','RESTORE='+str(int(restore)),web,'node','--input-type=module',data=SMOKE)
            print(result,flush=True)
            expected='theme: dark' if restore else 'theme: light'
            assert expected in (root/'config'/'configuration.yml').read_text()


SMOKE="""
import fs from 'node:fs'
import assert from 'node:assert/strict'
const origin=process.env.ORIGIN
const headers={Origin:origin,'Content-Type':'application/json'}
let state={}
async function api(op,args={}){
 const res=await fetch(origin+'/api/'+op,{method:'POST',headers,body:JSON.stringify({base:state.base,rev:state.rev,...args})})
 const result=await res.json()
 if(!res.ok)throw Error(op+' '+result.error)
 if(op==='login')headers.Cookie=res.headers.get('set-cookie').split(';')[0]
 if(op==='state'){state=result;headers['X-CSRF-Token']=state.csrf}
 return result
}
await api('login',{password:fs.readFileSync(process.env.PASSWORD_FILE,'utf8').trim()})
await api('state')
assert.equal(state.status.status,'running')
const restore=process.env.RESTORE==='1'
if(!restore){
 await api('edit',{changes:[{path:['theme'],value:'light'}]})
 await api('state')
 const themeRevision=state.rev
 await api('edit',{changes:[{path:['access_control','rules',0,'policy'],value:'two_factor'}]})
 await api('state')
 assert.equal(state.canUndo,true)
 const preview=await api('undo-preview')
 assert.equal(preview.clearsDraft,false)
 await api('undo',{ticket:preview.ticket,confirm:true})
 await api('state')
 assert.equal(state.rev,themeRevision)
}
const review=await api('review',restore?{restore:state.backups[0].id}:{})
assert.ok(review.ticket,JSON.stringify(review.checks))
const result=await api('apply',{confirm:true,phrase:review.phrase,ticket:review.ticket})
assert.notEqual(result.started,state.status.started)
await api('state')
assert.equal(state.pending,false)
assert.equal(state.recovery,null)
assert.equal(state.backups.length,restore?2:1)
console.log(restore?'Restore ready':'Apply ready',result.status,state.backups.length,'snapshot(s)')
"""

if __name__ == '__main__':
    try:
        main()
    except subprocess.CalledProcessError as e:
        print(e.stderr[-1100:])
        raise SystemExit(1)
