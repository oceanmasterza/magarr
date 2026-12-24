# First login (Windows)

Magarr is self-hosted. **There is no Magarr website account**, no emailed password, and no credentials to collect from magarr.media or GitHub.

## What to do after install

1. Start Magarr (Start Menu shortcut or Windows service).
2. Open `http://127.0.0.1:8786` **on the same PC**. The published 0.1.0 beta listens on port 8787 instead.
3. When the page says **Create your Magarr login**, invent any username and a password of at least 12 characters, then confirm the password.
4. Remember that pair. Magarr stores it only under the install’s `runtime/` on that computer. It is **not** your Windows user password.

## Returning later

Use the same Magarr username and password. The browser stays signed in for 30 days on that host/port.

## Forgot password

Use **Forgot password?** on the sign-in page. Magarr writes a one-time recovery code into a file on the Magarr PC (path shown in the UI). Open that file, paste the code, and set a new password. No email is involved.

## Advanced: API key (optional)

Only for scripts. Magarr creates a random key in:

`{install}\runtime\api-token`

Example install path: `C:\ProgramData\Magarr\runtime\api-token`.

Copy the whole file contents into **Advanced: local API key** on the sign-in page. That key is not a Windows password and is not published on the website.

## What this is not

- Not a Microsoft / Windows login
- Not a magarr.media account
- Not a GitHub login
- Not something an agent can “look up” for you

## Need help?

Setup questions belong on the [wiki](https://magarr.media/wiki/), [Forums](https://github.com/oceanmasterza/magarr/discussions), [Discord](https://magarr.media/wiki/asking-for-help.html#discord), or [IRC](https://web.libera.chat/?channels=#magarr). See [Asking for help](https://magarr.media/wiki/asking-for-help.html). GitHub Issues are for bugs and feature requests only.
