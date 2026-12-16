---
npm/@listmonk-ops/openapi: minor (Added)
---

The OpenAPI overlay now documents the Listmonk 6.2 user role routes that upstream's spec omits: `GET /roles/users`, `POST /roles/users` and `PUT /roles/users/{id}`, taken from the tagged `cmd/handlers.go`, `cmd/roles.go` and `auth.Role` model. The SDK now generates `getUserRoles`, `createUserRole` and `updateUserRoleById` with the new `UserRole`, `UserRoleInput` and `RoleListPermission` types. `client.userRole` keeps its validating behaviour, and its `UserRoleInput` is now an alias of the generated type with the same shape.
