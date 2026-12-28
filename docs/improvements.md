# Authelia Admin improvements

## HTTP API

Complete the shared request schemas in [server/api.js](../server/api.js). Include the fields consumed by simulation, snapshot, recovery and draft operations in the generated OpenAPI document. Check that the panel’s existing requests still pass validation.

## Live Logs

Link log entries to relevant access rules from [Event details](../ui/logs.js). Identify candidate rules using the request host and let operators open them in the editor. Keep the simulation available to check conditions and rule order.
