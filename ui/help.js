// Keys match the YAML paths used by the form editors.
const database = {
  address: 'Where Authelia connects to the database server, including its port.',
  database: 'Name of the database that holds Authelia’s tables.',
  username: 'The database account Authelia uses to read and update those tables.',
  password: 'Password for the database account. Leave blank to keep the current value.',
}

export const fieldHelp = {
  authentication_backend: {
    'file.path': 'Path to the YAML file of users and password hashes inside the Authelia container.',
    'file.password.algorithm':
      'How Authelia hashes new passwords for file-based accounts. Changing this does not rewrite existing hashes.',
    'ldap.address':
      'Where to reach the directory server. Include the protocol and port, for example ldaps://directory.example.org:636.',
    'ldap.start_tls':
      'Upgrade an ldap:// connection to an encrypted connection. An ldaps:// connection already starts encrypted.',
    'ldap.base_dn':
      'The starting point for directory searches. For example, dc=example,dc=org represents example.org.',
    'ldap.user':
      'The directory account Authelia uses to look up users and groups. Some directories require its full distinguished name (DN).',
    'ldap.password': 'Password for the directory lookup account. Leave blank to keep the current value.',
    'ldap.users_filter':
      'The LDAP search that finds a person at sign-in. The {input} placeholder stands for what they typed.',
    'ldap.groups_filter':
      'The LDAP search that finds a user’s groups. Access rules can use those memberships.',
  },
  password_policy: {
    'standard.enabled': 'Apply the length and character requirements below when someone sets a new password.',
    'standard.min_length': 'Shortest password Authelia will accept, measured in characters.',
    'standard.max_length':
      'Longest password Authelia will accept. Set 0 for no upper limit from this policy.',
    'standard.require_uppercase': 'Require at least one uppercase letter, such as A.',
    'standard.require_lowercase': 'Require at least one lowercase letter, such as a.',
    'standard.require_number': 'Require at least one digit, such as 7.',
    'standard.require_special': 'Require at least one special character, such as ! or #.',
    'zxcvbn.enabled':
      'Use the zxcvbn estimator to check how easy a password is to guess, including common words and patterns.',
    'zxcvbn.min_score':
      'Choose a minimum score from 1 to 4. Higher scores require harder-to-guess passwords. Setting 0 uses the default score of 3.',
  },
  regulation: {
    max_retries:
      'How many failed sign-ins trigger a lockout within the failure window. Set 0 to turn off this protection.',
    find_time:
      'How far back Authelia counts failed attempts. With 2m, failures older than two minutes no longer count.',
    ban_time:
      'How long sign-in stays blocked after the limit is reached. For example, 5m means five minutes.',
  },
  session: {
    name: 'Name of the browser cookie that identifies a session. Changing it can make people sign in again.',
    same_site:
      'When browsers send the cookie from another site. Strict limits cross-site use, Lax allows typical link visits, and None allows cross-site requests over HTTPS.',
    expiration:
      'How long a normal sign-in lasts, even if the person stays active. For example, 8h means eight hours.',
    inactivity: 'How long a session may sit idle before Authelia signs the user out.',
    remember_me: 'How long a sign-in lasts when someone selects Remember me. Set -1 to hide this option.',
    secret: 'Key that encrypts sessions stored in Redis. Changing it can invalidate existing sessions.',
    cookies:
      'List the domains that share sign-in and the Authelia portal URL for each. A domain can override the session defaults above.',
    'redis.host': 'The Redis server that stores sessions so several Authelia instances can share them.',
    'redis.port': 'Port used to connect to Redis, commonly 6379.',
    'redis.password': 'Password Authelia uses to connect to Redis. Leave blank to keep the current value.',
  },
  totp: {
    disable:
      'True removes authenticator app codes as a sign-in option. Check that users have another second factor first.',
    issuer: 'Service name shown beside the account in the authenticator app.',
    period: 'How many seconds each code lasts before the app shows a new one.',
    skew: 'How many code intervals to accept on either side of the current one. A value of 1 also accepts the previous and next intervals.',
    digits: 'Number of digits in each code. The authenticator app must support this length.',
    algorithm:
      'Hash algorithm the app and server use to generate matching codes. Check app support before changing it.',
  },
  webauthn: {
    disable: 'True turns off WebAuthn, including registered security keys and passkeys.',
    enable_passkey_login:
      'Allow users to start sign-in with a passkey. A two-factor policy can still require another step.',
    display_name:
      'The service name shown by the browser or device when registering a credential. RP means relying party.',
    timeout: 'How long the browser is asked to wait for someone to use their device or security key.',
    'selection_criteria.user_verification':
      'Whether the device must verify the person with a PIN or biometrics. Preferred asks when available. Required rejects devices that cannot verify.',
  },
  duo_api: {
    disable: 'True turns off Duo as a second factor. Users will need another method for protected apps.',
    hostname: 'The API hostname Duo assigns to this integration. Copy it from the Duo dashboard.',
    integration_key: 'Identifies the Authelia integration in your Duo account.',
    secret_key: 'Secret Duo provides for signing API requests. Keep it separate from the integration key.',
    enable_self_enrollment: 'Allow users to register their own Duo devices from the Authelia portal.',
  },
  storage: {
    'local.path':
      'File location for the SQLite database. Use a persistent volume so records survive container replacement.',
    encryption_key:
      'Protects sensitive values in the database. Back it up securely and migrate encrypted data before rotating it.',
    ...Object.fromEntries(
      ['postgres', 'mysql'].flatMap((db) =>
        Object.entries(database).map(([field, text]) => [db + '.' + field, text]),
      ),
    ),
  },
  notifier: {
    'filesystem.filename':
      'Write notifications to this file for testing. Anyone who can read it may see verification links.',
    'smtp.address':
      'Mail server address, including the protocol and port, for example smtp://mail.example.org:587.',
    'smtp.sender': 'The From address recipients see. The mail server must allow this sender.',
    'smtp.username': 'Account Authelia uses to sign in to the mail server.',
    'smtp.password': 'Password for the mail account. Leave blank to keep the current value.',
    'smtp.subject': 'Email subject template. The {title} placeholder inserts the notification title.',
  },
  identity_providers: {
    'oidc.lifespans.access_token':
      'How long an application can use an access token to call a protected service.',
    'oidc.lifespans.refresh_token':
      'How long an application can request fresh access tokens without another sign-in.',
    'oidc.lifespans.id_token':
      'How long the signed statement about who signed in remains valid. The app manages its own session separately.',
    'oidc.lifespans.authorize_code': 'How long an app has to exchange a one-time sign-in code for tokens.',
    'oidc.lifespans.custom':
      'Define named sets of token lifetimes in YAML. Assign one to a client using its lifespan profile.',
    'oidc.hmac_secret':
      'A shared secret Authelia uses internally to sign tokens. Changing it can invalidate issued tokens.',
  },
  server: {
    address:
      'Where Authelia listens for requests inside its container. The reverse proxy must reach this address and port.',
    asset_path:
      'Directory containing custom portal assets, such as a logo or favicon. This affects the sign-in portal.',
    disable_healthcheck:
      'True stops Authelia from preparing its container health check. Monitoring and restart checks may then fail.',
  },
  log: {
    level:
      'Least severe events to record. Trace and debug include more detail and may reveal sensitive information.',
    format:
      'JSON separates event fields for tools such as Live Logs. Text is formatted for reading in a terminal.',
    file_path:
      'Where Authelia writes its log file. The panel’s LOG_FILE setting separately selects which file Live Logs reads.',
    keep_stdout:
      'Also send events to the container log when writing to a file. This lets Docker collect them too.',
  },
  client: {
    client_id:
      'Unique identifier the app sends to Authelia. It must match the client ID configured in the app.',
    client_name: 'Friendly application name people see when asked to approve access.',
    public:
      'Choose true for an app that cannot keep a secret, such as a mobile app. This setting controls how the app authenticates. Access policies decide who can use it.',
    authorization_policy:
      'Which sign-in checks users must pass for this application. Use a policy such as two_factor or a named provider policy.',
    client_secret:
      'Paste the hash here or use the generator below. The application needs the original secret. Leave blank to keep the stored value.',
    redirect_uris:
      'Exact callback addresses Authelia may send users to after sign-in. Match the app’s scheme, host, port and path.',
    scopes:
      'Permissions this application can request. Each scope can expose information or enable a type of access.',
    grant_types:
      'Ways the app may obtain tokens. For example, authorization_code lets it exchange a sign-in code for tokens.',
    response_types:
      'What Authelia may return to the browser after approval. Use code for the authorization code flow.',
    lifespan:
      'Name of a custom set of token lifetimes defined under OIDC provider. Leave blank to use provider defaults.',
    require_pkce:
      'Require proof that the app exchanging the code is the same app that started sign-in. This helps protect intercepted codes.',
    pkce_challenge_method:
      'How the app proves it started sign-in. S256 sends a hash of the verifier. Plain sends the verifier directly.',
    consent_mode:
      'Controls when Authelia asks users to approve access. Explicit prompts for approval. Implicit skips the prompt.',
    token_endpoint_auth_method:
      'How the app identifies itself when exchanging a code. client_secret_basic uses the HTTP Authorization header. client_secret_post uses the request body. Match the app’s setting.',
  },
  simulator: {
    name: 'Give the request a unique name to save it for future reviews.',
    expected: 'Review flags any proposed policy that differs from this expectation.',
    domain: 'The site being requested, without https:// or a path.',
    method: 'What the browser is doing. GET usually reads a page. POST often submits a form.',
    subject:
      'List the test user and their groups, separated by commas. Leave blank for an anonymous request.',
    ip: 'The client address Authelia would see, used to match network rules.',
    resource: 'The part of the URL after the hostname, such as /admin/users.',
    query: 'Parameters after the question mark, such as page=1. Omit the question mark.',
  },
  rule: {
    policy:
      'Deny blocks the request. Bypass skips sign-in. One factor requires sign-in, and two factors require an additional check.',
    methods: 'Limit this rule to request methods such as GET or POST. Leave blank to match any method.',
    domain:
      'Hostnames this rule protects, such as wiki.example.org. Enter hostnames without the protocol or path.',
    domain_regex: 'Match hostnames with regular expressions when a list of domain names is too restrictive.',
    networks: 'Match the requester’s IP address against ranges such as 192.0.2.0/24 or a named network.',
    resources:
      'Match the URL path using regular expressions. For example, ^/admin/ matches paths starting with /admin/.',
    subject:
      'Match users or groups. For example, a YAML list item of “- group:admins” matches members of the admins group.',
    query:
      'Match parameters after the question mark in a URL. Each YAML condition specifies a key and can test its value or presence.',
  },
}

export const endpointHelp = {
  Issuer: 'Identifies the provider that issues tokens for this app.',
  Discovery: 'Lets the app find the provider’s endpoints and supported features automatically.',
  Authorization: 'Where the app sends the browser to start sign-in.',
  Token: 'Where the app exchanges a code or refresh token for new tokens.',
  'User info': 'Where the app can request the user details its access token permits.',
  JWKS: 'Public keys the app can use to verify signed tokens.',
}
