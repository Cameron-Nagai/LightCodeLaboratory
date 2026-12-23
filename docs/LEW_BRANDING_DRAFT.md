# LightCode Labs - Google sign-in review draft

Historical draft only. The published policies are in `worker/publicPages.ts`.
The public overview at `/lew/about` and the signed-out landing page at `/lew`
share the copy in `src/cloud/overview.ts`.

## App overview - /lew

LightCode Labs LED Engineering Workspace helps you plan LED installations,
estimate power and voltage drop, and export wiring diagrams. Work locally
without an account or sign in to save projects and custom hardware to your
private cloud workspace. Google sign-in is optional.

[Privacy policy](/lew/privacy) | [Terms of service](/lew/terms)

## Privacy policy - /lew/privacy

Guest projects, hardware libraries and preferences are saved in your browser
on this site. Signing in does not automatically upload guest projects. You
can choose to copy a project and its library into your account. Export
anything you want to keep before clearing site data.

Clerk manages sign-in and sessions. If you choose Google, we request your
Google account identifier, email address and basic profile information
to identify you and sign you in. We use your verified account identity
to control access to your private workspace. Google sign-in does not
require access to Gmail messages or Google Drive files.

Cloudflare hosts the workspace service. The database stores account identifiers,
projects, notes, hardware libraries, preferences and previous workspace versions
for sync and recovery. Avoid including sensitive personal details in project notes.
Clerk and Cloudflare process technical information such as IP addresses and
browser details when providing authentication, security and hosting.

You can download your workspace from Backups. Deleting a sign-in account
does not automatically remove stored workspace data. To request access,
correction or deletion of account and workspace data, contact
hello@lightcodelabs.studio. Do not send passwords or verification codes.

[Before publication: state how long active and inactive workspaces, history,
and independent backups are kept, and when deletion requests take effect.]

## Terms of service - /lew/terms

LightCode Labs LED Engineering Workspace provides planning estimates, not
certified electrical designs or approval to install equipment. Verify component
ratings, wiring, protection and calculations against manufacturer documentation
and applicable electrical codes. Have a qualified professional review the
design before installation.

Use only accounts and project data you are authorized to use. Protect your
sign-in credentials. Do not attempt to access another user's workspace or
interfere with the service. Keep independent exports of important work;
browser storage can be cleared and cloud history is limited.

For support or account questions, contact hello@lightcodelabs.studio.
