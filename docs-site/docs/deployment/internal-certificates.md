# Internal Certificates

Read this if your network uses self-signed certificates or its own certificate authority (CA), so that services like
GitLab or your identity provider have certificates the public internet doesn't know.

## What has to trust what

| Connection                                           | What has to trust the certificate                                                        |
| :--------------------------------------------------- | :--------------------------------------------------------------------------------------- |
| Store to GitLab, the identity provider or the bucket | The **store**, with `NODE_EXTRA_CA_CERTS`. See below.                                    |
| People to the notebook                               | **Their browsers.** Your organization usually installs its CA on managed machines.       |
| Keycloak run here, to services it calls              | **Keycloak**, with `KC_TRUSTSTORE_PATHS`. There is an example in `compose.keycloak.yml`. |
| Editor and relay                                     | Nothing. They don't connect to your other services.                                      |

The certificate the notebook itself is served with is a separate thing:
[Add your certificate](/deployment/core#_4-add-your-certificate).

## Trust your CA in the store

**1. Get the CA certificate** in PEM format, a text file that starts with `-----BEGIN CERTIFICATE-----`. Save it as
`certs/internal-ca.crt`. You need the certificate of the CA that _signed_ GitLab's or the provider's certificate. If
that certificate is self-signed, with no CA, use the certificate itself.

If you have more than one, paste them one after another into the same file:

```bash
cat root-ca.crt intermediate-ca.crt > certs/internal-ca.crt
```

A file in the binary DER format has to be converted first:

```bash
openssl x509 -inform der -in internal-ca.cer -out certs/internal-ca.crt
```

**2. Give it to the store** in `compose.yml`:

```yaml
store:
  environment:
    NODE_EXTRA_CA_CERTS: /certs/internal-ca.crt
  volumes:
    - ./certs/internal-ca.crt:/certs/internal-ca.crt:ro
```

This adds to the public CAs the store already trusts. Mount only this file, not the whole `certs` folder, which also has
your private key in it.

The store doesn't run as root, so everyone has to be able to read the file. A CA certificate isn't secret:

```bash
chmod 644 certs/internal-ca.crt
```

**3. Recreate the store.** The file is only read when it starts:

```bash
docker compose up -d --force-recreate store
```

## Check it

Ask from inside the container, with the address the store uses:

```bash
docker compose exec store node -e "fetch('https://gitlab.example.gov').then(r => console.log('OK', r.status), e => console.log(e.cause))"
```

`OK` with any number means the certificate is trusted. For GitLab, an owner can also choose **Test** in the
workspace's settings.

## If it still fails

The workspace's settings and the scrum say when GitLab's certificate is the problem, and the store writes the reason to its
log: `docker compose logs store`. For the identity provider, the reason is shown at sign-in.

| Code                                                                   | What to do                                                                                                                                            |
| :--------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SELF_SIGNED_CERT_IN_CHAIN`, `DEPTH_ZERO_SELF_SIGNED_CERT`             | The store doesn't have the CA, or has a different one. Check `NODE_EXTRA_CA_CERTS`, and that the store was recreated.                                 |
| `UNABLE_TO_VERIFY_LEAF_SIGNATURE`, `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` | The same, or an intermediate is missing. Have the service send its full chain, or add the intermediate to your file.                                  |
| `ERR_TLS_CERT_ALTNAME_INVALID`                                         | The certificate is for another name. Use a name that is on it in `GITLAB_URL` or `OIDC_ISSUER`. An IP address only works if the certificate lists it. |
| `CERT_HAS_EXPIRED`                                                     | Renew that service's certificate.                                                                                                                     |
| `Ignoring extra certs from ...` in the log                             | The file isn't there, can't be read or isn't PEM. The store starts anyway, without it.                                                                |

::: danger Don't turn certificate checks off
`NODE_TLS_REJECT_UNAUTHORIZED=0` makes the errors go away by accepting any certificate, for everything the store connects
to. Anyone on the network could then pose as your identity provider or GitLab, and collect the tokens sent to them.
:::

## GitLab calling the store

With a [webhook](/guide/workspaces#webhook), GitLab connects to the store, so GitLab has to trust the certificate on the
store's address. `NODE_EXTRA_CA_CERTS` doesn't help here: it is about what the store trusts.

On a GitLab installed with the Linux package, put your CA's certificate in `/etc/gitlab/trusted-certs/` and run
`sudo gitlab-ctl reconfigure`. **Test** on the webhook's page in GitLab says whether it worked.
