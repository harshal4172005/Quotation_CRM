# Oracle operations

The application binds to 127.0.0.1:8181. Nginx serves it at https://p3q.140.245.195.222.sslip.io/ using the same hosting pattern as Prism. The previous Quotations hostname redirects to this origin. Application files, releases, dependencies, secrets, SQLite data, and backups live under /opt/quotation-crm. The runtime environment file is mode 0600. Keep provider credentials out of archives, shell history, GitHub, and the browser.

## Connect

Open /quotation for quotations and /admin for administration. Employees can also sign in at /login and administrators at /admin/login. Sign-in uses a code emailed to the registered address. Administrators send employee or administrator welcome emails from the Admin page. Initial administrator setup is at /admin/login?mode=setup and needs a one-time code whose SHA-256 digest and expiry are in data/setup.json. The setup endpoint closes after the first account is created.

Configure SMTP_USER, an SMTP password, and a generated OTP_SECRET of at least 32 characters in the private app environment before enabling sign-in. The default SMTP service is Gmail on port 465. To switch to connect@p3q.in, run `python3 /opt/quotation-crm/current/deploy/configure-hostinger-mail.py` in an interactive SSH session. Enter the Hostinger mailbox password at the hidden prompt. The script verifies SMTP authentication, saves the settings in the private environment, and restarts only the quotation service. Use the same command to rotate the Hostinger mailbox password.

To verify SMTP authentication without sending mail, run `node --env-file=.env --input-type=module -e 'import {createMailer} from "./current/src/mail.js"; await createMailer(process.env).verify()'` from the project folder.

## Release

Use a Git commit as the source of each release. Package it with git archive and transfer the resulting tar.gz to incoming/<commit>.tar.gz in the app folder. Run deploy/release.sh from that archive with the full Git SHA. Use bash to invoke it. The script installs locked dependencies, runs the test suite, snapshots existing data, activates the commit through the current symlink, and checks loopback health. It attempts to restore the prior release if the new process fails its health check.

The p3q-quotation.service unit starts at boot and runs as a dedicated non-login user. The release script restarts this unit when it is installed. Use `sudo systemctl status p3q-quotation` and `sudo journalctl -u p3q-quotation` for diagnostics.

The app uses its own nginx site configuration and Certbot renewal entries. The HTTP vhost serves the ACME path from /opt/quotation-crm/acme and redirects other requests to HTTPS. For initial provisioning, install nginx-http.conf as the app's vhost and reload nginx after a successful configuration check. Request the p3q-operations certificate with Certbot's webroot plugin and a renewal deploy hook to reload nginx. The HTTPS configuration also uses the quotation-crm certificate for the redirect from the previous hostname. Run enable-https.sh from the active release to configure the app user, service, HTTPS origin, and final vhost.

## Backups

Follow the Prism rule to use SQLite's online backup API before maintenance. The release script snapshots the database into backups before changing an existing release. To take a manual snapshot, run `sudo -u p3q-quotation env DATA_DIR=/opt/quotation-crm/data BACKUP_DIR=/opt/quotation-crm/backups node /opt/quotation-crm/current/src/backup.js`. Keep the most recent 14 snapshots. Administrator rate workbooks are backed up with the database. Individual quotation workbook uploads are parsed in memory, and approved PDFs are generated from SQLite data.

To verify a snapshot, open it read-only and run PRAGMA integrity_check. To restore, stop the quotation process, preserve a snapshot of the current database, move its database and WAL/SHM files together to a quarantined directory inside the project folder, copy the verified snapshot to data/operations.sqlite, and start the chosen release. Keep production database copies inside the protected folder. Off-host backups require a separately configured destination.
