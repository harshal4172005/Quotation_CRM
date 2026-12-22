# P3Q Operations

Quotations is the first module in the P3Q company workspace. Employees create and revise drafts by chat, workbook import, or manual editing. Administrators review quotes and approve individual document downloads.

## Run locally

Install Node.js 22.13 or later and run `npm ci`, `npm test`, and `npm start`. The default origin is `http://127.0.0.1:8181`. See [Oracle operations](deploy/OPERATIONS.md) for administrator setup, environment variables, release and backup procedures.

## Quotation workflow

1. Enter the client, items, unit rates in INR, GST, delivery, validity, and payment terms. The assistant reports missing fields. Preview totals use server-side paise arithmetic.
2. Import a workbook by adding **Description**, **Quantity**, and **Rate** headers to its first sheet. The import replaces the current line items. Review imported details before submitting. TXT and CSV attachments can be reviewed in the message composer before sending.
3. Submit a completed quotation. An administrator can return it for changes or approve it. Approval locks its contents.
4. Request the approved quote's PDF. An administrator can grant or revoke access for the requesting employee and that specific quote. Grants expire after 24 hours. Denied attempts and decisions appear in the activity log.

The assistant uses configured providers in order and falls back to local extraction for common input patterns. Configured providers receive the current quotation and the message being processed. Manual editing is available for all quotation fields.

Preview pages carry the current user's watermark. Screenshot and recording requests record administrative policy decisions. Enforcing OS or third-party capture restrictions and reporting their events requires a managed device or a native integration.
