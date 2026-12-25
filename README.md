# teamrig relay

The mailbox server two teamrig homes trade sealed envelopes through. It holds each envelope for its recipient until
the recipient fetches and acknowledges it, and never reads what is inside. The wire contract is
[contract/protocol.md](contract/protocol.md).

## Run it

Node 24 or newer, no runtime dependency:

```sh
npm start
```

It listens on `127.0.0.1:8080` until you set otherwise, and stops on Ctrl+C or `SIGTERM`. A bad setting stops the
start with exit code 2 and names the variable, never its value.

## Settings

Every setting is an environment variable; an empty one counts as unset. Numbers are plain decimal digits.

| Variable | Default | What it sets |
| --- | --- | --- |
| `TEAMRIG_RELAY_HOST` | `127.0.0.1` | the address the public listener binds; `0.0.0.0` serves every interface |
| `TEAMRIG_RELAY_PORT` | `8080` | the public listener's port; `0` lets the system pick |
| `TEAMRIG_RELAY_ORIGIN` | unset | the origin homes dial, such as `https://relay.example`; needed when the host is not `127.0.0.1` |
| `TEAMRIG_RELAY_ADMISSION_FILE` | `admission.txt` in the data folder | the file that lists the homes that may log in |
| `TEAMRIG_RELAY_ADMISSION_TOKEN` | unset | one token, 32 characters or more, that admits any home that sends it, in place of the file; never logged |
| `TEAMRIG_RELAY_OPERATOR_PORT` | unset | a second listener on `127.0.0.1` whose health answer carries the counters |
| `TEAMRIG_RELAY_OPERATOR_TOKEN` | unset | a bearer token, 32 characters or more, that shows the counters on the public listener; never logged |
| `TEAMRIG_RELAY_DATA_DIR` | `data` | the folder the mailboxes live in |
| `TEAMRIG_RELAY_BLOB_BYTES` | `262144` | the largest envelope (256 KiB) |
| `TEAMRIG_RELAY_POSTS_PER_HOME_PER_HOUR` | `600` | posts one home may make in an hour |
| `TEAMRIG_RELAY_MAILBOX_ENVELOPES` | `2000` | envelopes one mailbox holds |
| `TEAMRIG_RELAY_MAILBOX_BYTES` | `5242880` | bytes one mailbox holds (5 MiB) |
| `TEAMRIG_RELAY_SENDER_SHARE_PERCENT` | `50` | the share of a recipient's mailbox one sender may fill |
| `TEAMRIG_RELAY_STORAGE_BYTES` | `1073741824` | bytes the whole relay stores (1 GiB) |
| `TEAMRIG_RELAY_CHALLENGES_PER_ADDRESS_PER_MINUTE` | `30` | login challenges one address may ask for in a minute |
| `TEAMRIG_RELAY_LOGINS_PER_ADDRESS_PER_MINUTE` | `30` | logins one address may try in a minute |
| `TEAMRIG_RELAY_POSTS_PER_ADDRESS_PER_MINUTE` | `300` | posts one address may make in a minute |
| `TEAMRIG_RELAY_OPEN_CHALLENGES` | `1000` | login challenges held open at once |
| `TEAMRIG_RELAY_FETCH_ENVELOPES` | `100` | the most envelopes one fetch answers |
| `TEAMRIG_RELAY_JSON_BODY_BYTES` | `65536` | the largest JSON body (64 KiB) |

Each limit is a whole number of 1 or more; the envelope cap may not pass the mailbox cap, nor the mailbox cap the
storage cap. Mail is kept until its recipient acknowledges it or 7 days pass.

## Who may log in

A relay admits nobody until you say who. Add a line for each home to `admission.txt` in the data folder; blank lines
and lines that start with `#` are skipped:

```text
admit <the home's public key>
```

The relay reads the file at each login and each call, so an added home can log in at once and a removed one is refused
from its next call on, with no restart. At start it warns when the file is missing and names each line it cannot read
by its number.

To admit homes by one shared token instead, set `TEAMRIG_RELAY_ADMISSION_TOKEN`; setting the file as well stops the
start. To change the token, set a new one and restart.

A home signs its login for the origin it dialed, and the relay takes only its own: set `TEAMRIG_RELAY_ORIGIN` to the
address homes use, in lowercase, with no path or trailing slash. Unset, on `127.0.0.1`, it is
`http://127.0.0.1:<port>`.

The relay speaks plain HTTP, and logins and calls carry tokens. On any host but `127.0.0.1`, put a proxy that ends TLS
in front, and let only that proxy reach the relay's port.

## Health

`GET /v1/health` tells anyone only that the relay is up. The counters (mailboxes, envelopes, bytes, the oldest
envelope's age, login failures, quota refusals) are the operator's: send `authorization: Bearer <operator token>`, or
call the operator listener from the relay's own machine. No answer names a home.

## Build and test

```sh
npm ci --ignore-scripts
npm run check
```
