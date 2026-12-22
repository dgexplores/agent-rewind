# Security boundaries

Run the dashboard on loopback with synthetic inputs. It has no login or tenant separation. The server checks Host and Origin and restricts mutations to JSON. A local user with file access can read or alter stored data. Keep the state directory private. The public lab uses browser storage scoped to the Pages origin. Use synthetic inputs only. Clearing site data removes run history.

Treat planners and adapters as trusted Python code. A read-only replay skips engine tool dispatch, but arbitrary plugin code can have its own side effects. Require separate credentials, authorization and auditing for any real integration. Keep provider keys outside specifications and outputs.

Report a suspected issue through GitHub private vulnerability reporting if enabled or contact the repository owner privately. Include reproducible steps using synthetic fixtures. Keep credentials and personal data out of reports.
