# Firmware of the nodes

The server can hand a signed image to one node through the web panel of that node. It is **off** until it is switched on, and it has not been run against a real board: the tests use a stand-in for the panel, throwaway keys and made-up images.

## What it does

1. An administrator uploads an image and its `.sig.json` (`POST /api/v1/node-firmware/image`). The server checks the size, the SHA-256 and the Ed25519 signature that NEXUSWAVE-FIRMWARE writes (`nexuswave-fw/1|component|board|version|size|sha256`) with the key set on the server. It keeps the image in memory for one hour.
2. The administrator sends it to one node (`POST /api/v1/node-firmware/send`): the plan, the node id, the node id again as `confirm`, the address of the node, the SHA-256 of its certificate (`panel show` on its serial port), the certificate itself in PEM (`certificate`) and the password of its panel. The certificate can be saved from a browser that opens the panel, or with `openssl s_client -connect <address>:443 </dev/null | openssl x509`; the server takes it only when it has that SHA-256.
3. The server opens HTTPS to that address trusting that certificate and no other, signs in and sends the image. The node checks the signature, the component, the board and the version by itself, refuses when a restart would cut something, and restarts.

The address, the certificate and the password are used for that send and forgotten: they are not kept, not logged and not in any backup. Only private, link-local and loopback IPv4 addresses are taken. One send at a time. The audit log says who sent which node, not where it is.

`GET /api/v1/node-firmware` gives the staged image, the send in course and the last twenty. A refusal of the node comes back as `node_` and its word, for example `node_not_newer` or `node_not_now`.

The server does not check that the node with that id is the one at that address: the certificate is what names the device.

## Switching it on

In `server.env`, with an administrator token or account:

```
NEXUSWAVE_NODE_FIRMWARE=1
NEXUSWAVE_NODE_FIRMWARE_PUBLIC_KEY=<64 hexadecimal digits>
```

The node needs `web_panel 1`, `update_direct 1` and a panel password. The request travels to the server as any other: use Studio from the machine itself or over the HTTPS front of the installer, since the panel password is in it.

## Trying it without a node

`NEXUSWAVE_NODE_FIRMWARE_SIMULATE=1`: a made-up image is already staged, every send ends well and nothing leaves the server. The answers say `simulated`.
