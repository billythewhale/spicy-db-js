# spicedb-schema-js

Zero-runtime-dependency TypeScript helpers for building and serializing SpiceDB schemas.

```ts
import { defineSchema, serialize, validate } from "spicedb-schema-js";

const schema = defineSchema((s) => {
  s.definition("user");
  s.definition("document", (d) => {
    d.relation("viewer", (t) => t.type("user"));
    d.permission("view", (e) => e.rel("viewer"));
  });
});

const diagnostics = validate(schema);
const zed = serialize(schema);
```

MVP supports definitions, namespaced definitions, relations, wildcard/subrelation type refs, permissions, arrows, `nil`, deterministic serialization, validation, lint diagnostics, and the fluent builder. Caveats are intentionally not in this cut.
