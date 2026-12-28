import { bool } from './editor-common.js'
export let activeSection = 'authentication_backend'
export function selectSection(section) {
  activeSection = section
}
export const settings = {
  authentication_backend: [
    'Authentication',
    [
      ['file.path', 'User database path'],
      ['file.password.algorithm', 'Password algorithm'],
      ['ldap.address', 'LDAP address', 'wrapped'],
      ['ldap.start_tls', 'Start TLS', bool],
      ['ldap.base_dn', 'Base DN', 'wrapped'],
      ['ldap.user', 'Bind DN', 'wrapped'],
      ['ldap.password', 'Bind password', 'secret'],
      ['ldap.users_filter', 'User search filter', 'wrapped'],
      ['ldap.groups_filter', 'Group search filter', 'wrapped'],
    ],
    'Choose where Authelia checks usernames and passwords. Use either a local user file or an LDAP directory. Remove the unused backend in YAML.',
  ],
  password_policy: [
    'Password policy',
    [
      ['standard.enabled', 'Character rules', bool],
      ['standard.min_length', 'Minimum length', 'number'],
      ['standard.max_length', 'Maximum length', 'number'],
      ['standard.require_uppercase', 'Uppercase', bool],
      ['standard.require_lowercase', 'Lowercase', bool],
      ['standard.require_number', 'Number', bool],
      ['standard.require_special', 'Special character', bool],
      ['zxcvbn.enabled', 'Strength estimation', bool],
      ['zxcvbn.min_score', 'Minimum score', 'number'],
    ],
    'Set the checks for new passwords. Choose either fixed character rules or a strength score based on how hard the password is to guess.',
  ],
  regulation: [
    'Sign-in lockouts',
    [
      ['max_retries', 'Failed sign-in limit', 'number'],
      ['find_time', 'Failure window'],
      ['ban_time', 'Lockout duration'],
    ],
    'Temporarily block sign-ins after repeated failures. For example, three failures in two minutes could trigger a five-minute lockout.',
  ],
  session: [
    'Sessions & cookies',
    [
      ['name', 'Cookie name'],
      ['same_site', 'SameSite', ['strict', 'lax', 'none']],
      ['expiration', 'Expiration'],
      ['inactivity', 'Idle timeout'],
      ['remember_me', 'Remember me'],
      ['secret', 'Session secret', 'secret'],
      ['cookies', 'Cookie domains and URLs', 'yaml'],
      ['redis.host', 'Redis host'],
      ['redis.port', 'Port', 'number'],
      ['redis.password', 'Redis password', 'secret'],
    ],
    'A session cookie lets Authelia recognize someone who already signed in. Set which sites share it and when people must sign in again.',
  ],
  totp: [
    'App codes (TOTP)',
    [
      ['disable', 'Enable app codes', bool],
      ['issuer', 'Issuer'],
      ['period', 'Period (seconds)', 'number'],
      ['skew', 'Skew', 'number'],
      ['digits', 'Digits', 'number'],
      ['algorithm', 'Algorithm', ['SHA1', 'SHA256', 'SHA512']],
    ],
    'Time-based one-time passwords (TOTP) are short codes that an authenticator app generates on a schedule. Users enter a code as a second sign-in step.',
  ],
  webauthn: [
    'Passkeys & keys',
    [
      ['disable', 'Enable WebAuthn', bool],
      ['enable_passkey_login', 'Passkey login', bool],
      ['display_name', 'Service display name'],
      ['timeout', 'Timeout'],
      ['selection_criteria.user_verification', 'User verification', ['preferred', 'required', 'discouraged']],
    ],
    'WebAuthn lets people sign in with a passkey or security key. Check your HTTPS address and cookie domain before changing these settings.',
  ],
  duo_api: [
    'Duo approvals',
    [
      ['disable', 'Enable Duo', bool],
      ['hostname', 'Hostname'],
      ['integration_key', 'Integration key', 'secret'],
      ['secret_key', 'Secret key', 'secret'],
      ['enable_self_enrollment', 'Self enrollment', bool],
    ],
    'Duo lets users approve a second sign-in step on a registered device. Connect the Duo integration for your organization here.',
  ],
  storage: [
    'Storage',
    [
      ['local.path', 'SQLite path'],
      ['encryption_key', 'Encryption key', 'secret'],
      ...['postgres', 'mysql'].flatMap((db) =>
        [
          ['address', 'Address'],
          ['database', 'Database'],
          ['username', 'Username'],
          ['password', 'Password', 'secret'],
        ].map(([key, label, type]) => [
          db + '.' + key,
          (db === 'mysql' ? 'MySQL' : 'Postgres') + ' · ' + label,
          type,
        ]),
      ),
    ],
    'Choose one database for records such as registered devices and sign-in attempts. Migrate your data before switching databases.',
  ],
  notifier: [
    'Notifications',
    [
      ['filesystem.filename', 'Filesystem path'],
      ['smtp.address', 'SMTP address'],
      ['smtp.sender', 'Sender'],
      ['smtp.username', 'SMTP user'],
      ['smtp.password', 'SMTP password', 'secret'],
      ['smtp.subject', 'Subject'],
    ],
    'Choose one way to deliver messages such as password reset links. Use a file for testing or send email through a mail server using SMTP.',
  ],
  identity_providers: [
    'OIDC provider',
    [
      ['oidc.lifespans.access_token', 'Access token'],
      ['oidc.lifespans.refresh_token', 'Refresh token'],
      ['oidc.lifespans.id_token', 'ID token'],
      ['oidc.lifespans.authorize_code', 'Authorization code'],
      ['oidc.lifespans.custom', 'Custom lifespans', 'yaml'],
      ['oidc.hmac_secret', 'HMAC secret', 'secret'],
    ],
    'OpenID Connect (OIDC) lets apps use Authelia for sign-in. These settings control how long codes and tokens last. Use durations such as 15m or 1h.',
  ],
  server: [
    'Server',
    [
      ['address', 'Listen address'],
      ['asset_path', 'Asset path'],
      ['disable_healthcheck', 'Enable health check', bool],
    ],
    'Control how the Authelia sign-in portal accepts requests, loads custom assets and reports its health.',
  ],
  log: [
    'Logging',
    [
      ['level', 'Severity', ['trace', 'debug', 'info', 'warn', 'error']],
      ['format', 'Format', ['json', 'text']],
      ['file_path', 'File path'],
      ['keep_stdout', 'Also log to console', bool],
    ],
    'Choose which events Authelia records, their format and where to send them. These settings affect future events.',
  ],
}
export function preferences(ctx) {
  const { s, h, icon } = ctx
  return `<div class="ed-settings"><div class="ed-sections card">${Object.entries(settings)
    .map(
      ([k, [name]]) =>
        `<button data-editor="section:${k}" aria-pressed="${activeSection === k}">${h(name)}${icon('ChevronRight', 15)}</button>`,
    )
    .join('')}</div>
 <div class="card ed-form-shell"><div class="row between"><h3>${h(settings[activeSection][0])}</h3><span class="muted mono">${s.data[activeSection] ? 'In YAML' : 'Not set'}</span></div>
 <p class="ed-intro">${h(settings[activeSection][2])}</p>
 ${activeSection === 'session' ? `<p class="ed-note">${s.data.session?.redis ? 'Redis is configured. Check that the Redis host keeps data across restarts.' : 'No Redis configured. Restarting Authelia can sign people out.'}</p>` : ''}
 <div id="ed-form"></div></div></div>`
}
