# SezBots signing key

This directory holds the release signing key for `SezBots.apk` from v6.0.0
onwards.

- Keystore: `sezbots.keystore`
- Alias: `sezbots`
- Store password: `sezbots`
- Key password: `sezbots`

The repository is public, so treat this key as public. It is kept here so
future builds can update over the currently installed `com.sezbots.app`
without an uninstall. Do not use this key for anything sensitive.

Example signing:

```sh
java -jar uber-apk-signer.jar -a app-unsigned.apk \
  --ks signing/sezbots.keystore --ksAlias sezbots \
  --ksPass sezbots --ksKeyPass sezbots -o signed/
```

The APK is signed with APK Signature Scheme v2 and v3.
