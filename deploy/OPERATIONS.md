# Oracle operations

The application binds to 127.0.0.1:8181. Its files, releases, dependencies, secrets, SQLite database, logs, and backups live under /opt/quotation-crm. The server folder is marked by .quotation-owned and mode 0700. The runtime environment file is mode 0600. Keep provider credentials out of archives, shell history, GitHub, and the browser.

## Connect

Open an SSH local forward to Oracle and visit http://127.0.0.1:8181/login. Administrators sign in at /admin/login. Initial administrator setup is at /admin/login?mode=setup and needs a one-time code whose SHA-256 digest and expiry are in data/setup.json. The setup endpoint closes after the first account is created. Administrators create employee invitations from the Admin page and share them privately. Invitations last 24 hours.

## Release

Use a Git commit as the source of each release. Package it with git archive and transfer the resulting tar.gz to incoming/<commit>.tar.gz in the app folder. Run deploy/release.sh from that archive with the full Git SHA. Use bash to invoke it. The script installs locked dependencies, runs the test suite, snapshots existing data, activates the commit through the current symlink, and checks loopback health. It attempts to restore the prior release if the new process fails its health check.

The folder-only process starts with nohup. The same release command starts it after a reboot. A public HTTPS launch can use Prism's architecture, with a dedicated host name, TLS certificate and reverse proxy to loopback. Those changes require authorization to update the host's routing configuration. Configure PUBLIC_ORIGIN to the exact HTTPS scheme and host before enabling public traffic. Use a dedicated service account and service unit when host-level provisioning is approved.

## Backups

Follow the Prism rule to use SQLite's online backup API before maintenance. The release script snapshots the database into backups before changing an existing release. To take a manual snapshot from the project folder, run node --env-file=.env current/src/backup.js. Keep the most recent 14 snapshots. Raw workbook uploads are parsed in memory, and approved PDFs are generated from SQLite data.

To verify a snapshot, open it read-only and run PRAGMA integrity_check. To restore, stop the quotation process, preserve a snapshot of the current database, move its database and WAL/SHM files together to a quarantined directory inside the project folder, copy the verified snapshot to data/operations.sqlite, and start the chosen release. Keep production database copies inside the protected folder. Off-host backups require a separately configured destination.

