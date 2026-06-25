export interface Schema {
  definitions: Definition[];
}

export interface Definition {
  kind: "definition";
  prefix?: string;
  name: string;
  doc?: string;
  relations: Relation[];
  permissions: Permission[];
}

export interface Relation {
  kind: "relation";
  name: string;
  doc?: string;
  allowedTypes: TypeRef[];
}

export interface TypeRef {
  objectType: string;
  subrelation?: string;
  wildcard?: boolean;
}

export interface Permission {
  kind: "permission";
  name: string;
  doc?: string;
  expr: Expr;
}

export type Expr =
  | { kind: "ref"; name: string }
  | { kind: "arrow"; left: string; right: string; fn?: "any" | "all" }
  | { kind: "union"; left: Expr; right: Expr }
  | { kind: "intersection"; left: Expr; right: Expr }
  | { kind: "exclusion"; left: Expr; right: Expr }
  | { kind: "nil" };

export interface SerializeOptions {
  sort?: "alpha";
  indent?: "tab" | number | string;
  emitDocs?: boolean;
}

export interface ValidateOptions {
  allowExternalRefs?: boolean;
}

export interface Diagnostic {
  severity: "error" | "warning";
  message: string;
  path: string;
}

const namePattern = /^[a-z][a-z0-9_]*$/;
const reserved = new Set(["definition", "caveat", "relation", "permission", "with", "nil"]);
const binaryOps = {
  union: "+",
  intersection: "&",
  exclusion: "-",
} as const;

type BinaryExpr = Extract<Expr, { kind: keyof typeof binaryOps }>;

type DefinitionMember = Relation | Permission;

export const serialize = (schema: Schema, opts: SerializeOptions = {}): string => {
  const definitions = order(schema.definitions, opts, definitionId).map((definition) =>
    serializeDefinition(definition, opts),
  );
  return definitions.length === 0 ? "" : `${definitions.join("\n\n")}\n`;
};

export const validate = (schema: Schema, opts: ValidateOptions = {}): Diagnostic[] => [
  ...validateIdentifiers(schema),
  ...validateDuplicates(schema),
  ...validateRelations(schema),
  ...validateReferences(schema, opts),
  ...lint(schema),
];

export const lint = (schema: Schema): Diagnostic[] => {
  const definitions = new Map(schema.definitions.map((definition) => [definitionId(definition), definition]));
  return schema.definitions.flatMap((definition, definitionIndex) => [
    ...warnArrowRhsRelations(definition, definitionIndex, definitions),
    ...warnUnusedRelations(definition, definitionIndex),
  ]);
};

export const defineSchema = (build: (schema: SchemaBuilder) => void): Schema => {
  const builder = new SchemaBuilder();
  build(builder);
  return builder.toSchema();
};

export class SchemaBuilder {
  private definitions: Definition[] = [];

  definition(name: string, build?: (definition: DefinitionBuilder) => void): this {
    const { prefix, localName } = splitObjectType(name);
    const builder = new DefinitionBuilder(prefix, localName);
    build?.(builder);
    this.definitions.push(builder.toDefinition());
    return this;
  }

  toSchema(): Schema {
    return { definitions: this.definitions.map(cloneDefinition) };
  }
}

export class DefinitionBuilder {
  private relations: Relation[] = [];
  private permissions: Permission[] = [];

  constructor(private readonly prefix: string | undefined, private readonly name: string) {}

  doc(doc: string): this {
    this.pendingDoc = doc;
    return this;
  }

  relation(name: string, build: (types: TypeRefBuilder) => TypeRefBuilder | void): this {
    const types = new TypeRefBuilder();
    build(types);
    this.relations.push({ kind: "relation", name, doc: this.takeDoc(), allowedTypes: types.toTypeRefs() });
    return this;
  }

  permission(name: string, build: (expr: ExprBuilder) => Expr): this {
    const expr = build(new ExprBuilder());
    this.permissions.push({ kind: "permission", name, doc: this.takeDoc(), expr });
    return this;
  }

  toDefinition(): Definition {
    return {
      kind: "definition",
      prefix: this.prefix,
      name: this.name,
      relations: this.relations.map(cloneRelation),
      permissions: this.permissions.map(clonePermission),
    };
  }

  private pendingDoc: string | undefined;

  private takeDoc(): string | undefined {
    const doc = this.pendingDoc;
    this.pendingDoc = undefined;
    return doc;
  }
}

export class TypeRefBuilder {
  private refs: TypeRef[] = [];

  type(objectType: string, subrelation?: string): this {
    this.refs.push(subrelation ? { objectType, subrelation } : { objectType });
    return this;
  }

  wildcard(objectType: string): this {
    this.refs.push({ objectType, wildcard: true });
    return this;
  }

  toTypeRefs(): TypeRef[] {
    return this.refs.map((ref) => ({ ...ref }));
  }
}

export class ExprBuilder {
  rel(name: string): Expr {
    return { kind: "ref", name };
  }

  arrow(left: string, right: string): Expr {
    return { kind: "arrow", left, right };
  }

  arrowAny(left: string, right: string): Expr {
    return { kind: "arrow", left, right, fn: "any" };
  }

  arrowAll(left: string, right: string): Expr {
    return { kind: "arrow", left, right, fn: "all" };
  }

  union(first: Expr, second: Expr, ...rest: Expr[]): Expr {
    return foldBinary("union", first, second, rest);
  }

  and(first: Expr, second: Expr, ...rest: Expr[]): Expr {
    return foldBinary("intersection", first, second, rest);
  }

  sub(left: Expr, right: Expr): Expr {
    return { kind: "exclusion", left, right };
  }

  nil(): Expr {
    return { kind: "nil" };
  }
}

const serializeDefinition = (definition: Definition, opts: SerializeOptions): string => {
  const header = `definition ${definitionId(definition)}`;
  const doc = serializeDoc(definition.doc, "", opts);
  const members: DefinitionMember[] = [
    ...order(definition.relations, opts, (relation) => relation.name),
    ...order(definition.permissions, opts, (permission) => permission.name),
  ];

  const body =
    members.length === 0
      ? `${header} {}`
      : `${header} {\n${members.map((member) => serializeMember(member, opts)).join("\n")}\n}`;

  return `${doc}${body}`;
};

const serializeMember = (member: DefinitionMember, opts: SerializeOptions): string => {
  const pad = indent(opts);
  const doc = serializeDoc(member.doc, pad, opts);
  const line =
    member.kind === "relation"
      ? `relation ${member.name}: ${member.allowedTypes.map(serializeTypeRef).join(" | ")}`
      : `permission ${member.name} = ${serializeExpr(member.expr)}`;

  return `${doc}${pad}${line}`;
};

const serializeTypeRef = (ref: TypeRef): string =>
  `${ref.objectType}${ref.subrelation ? `#${ref.subrelation}` : ""}${ref.wildcard ? ":*" : ""}`;

const serializeExpr = (expr: Expr, parent?: BinaryExpr["kind"], side?: "left" | "right"): string => {
  if (expr.kind === "ref") return expr.name;
  if (expr.kind === "nil") return "nil";
  if (expr.kind === "arrow") {
    return expr.fn ? `${expr.left}.${expr.fn}(${expr.right})` : `${expr.left}->${expr.right}`;
  }

  const text = `${serializeExpr(expr.left, expr.kind, "left")} ${binaryOps[expr.kind]} ${serializeExpr(expr.right, expr.kind, "right")}`;
  return parent && (parent !== expr.kind || (parent === "exclusion" && side === "right")) ? `(${text})` : text;
};

const serializeDoc = (doc: string | undefined, pad: string, opts: SerializeOptions): string => {
  if (!doc || opts.emitDocs === false) return "";
  const lines = doc.split(/\r?\n/);
  return lines.length === 1
    ? `${pad}/** ${lines[0]} */\n`
    : `${pad}/**\n${lines.map((line) => `${pad} * ${line}`).join("\n")}\n${pad} */\n`;
};

const validateIdentifiers = (schema: Schema): Diagnostic[] =>
  schema.definitions.flatMap((definition, definitionIndex) => {
    const base = `definitions[${definitionIndex}]`;
    const diagnostics = [
      ...validateName(definition.name, `${base}.name`),
      ...(definition.prefix ? validateName(definition.prefix, `${base}.prefix`) : []),
    ];

    definition.relations.forEach((relation, relationIndex) => {
      diagnostics.push(...validateName(relation.name, `${base}.relations[${relationIndex}].name`));
    });

    definition.permissions.forEach((permission, permissionIndex) => {
      diagnostics.push(...validateName(permission.name, `${base}.permissions[${permissionIndex}].name`));
    });

    return diagnostics;
  });

const validateName = (name: string, path: string): Diagnostic[] => {
  const diagnostics: Diagnostic[] = [];
  if (!namePattern.test(name)) diagnostics.push(error(`${name} is not a valid SpiceDB identifier`, path));
  if (reserved.has(name)) diagnostics.push(error(`${name} is reserved`, path));
  return diagnostics;
};

const validateObjectType = (objectType: string, path: string): Diagnostic[] => {
  const parts = objectType.split("/");
  if (parts.length > 2) return [error(`${objectType} is not a valid SpiceDB object type`, path)];
  return parts.flatMap((part, index) => validateName(part, parts.length === 1 ? path : `${path}.${index === 0 ? "prefix" : "name"}`));
};

const validateDuplicates = (schema: Schema): Diagnostic[] => [
  ...duplicates(schema.definitions.map(definitionId), "definitions", "Duplicate definition"),
  ...schema.definitions.flatMap((definition, definitionIndex) =>
    duplicates(
      [...definition.relations.map((relation) => relation.name), ...definition.permissions.map((permission) => permission.name)],
      `definitions[${definitionIndex}]`,
      "Duplicate relation/permission name",
    ),
  ),
];

const validateRelations = (schema: Schema): Diagnostic[] =>
  schema.definitions.flatMap((definition, definitionIndex) =>
    definition.relations.flatMap((relation, relationIndex) => {
      const base = `definitions[${definitionIndex}].relations[${relationIndex}]`;
      return [
        ...(relation.allowedTypes.length === 0 ? [error(`${relation.name} must allow at least one type`, `${base}.allowedTypes`)] : []),
        ...relation.allowedTypes.flatMap((ref, refIndex) => [
          ...validateObjectType(ref.objectType, `${base}.allowedTypes[${refIndex}].objectType`),
          ...(ref.subrelation ? validateName(ref.subrelation, `${base}.allowedTypes[${refIndex}].subrelation`) : []),
          ...(ref.wildcard && ref.subrelation ? [error("TypeRef cannot be both wildcard and subrelation", `${base}.allowedTypes[${refIndex}]`)] : []),
        ]),
      ];
    }),
  );

const validateReferences = (schema: Schema, opts: ValidateOptions): Diagnostic[] => {
  const definitions = new Map(schema.definitions.map((definition) => [definitionId(definition), definition]));

  return schema.definitions.flatMap((definition, definitionIndex) => {
    const relations = new Set(definition.relations.map((relation) => relation.name));
    const permissions = new Set(definition.permissions.map((permission) => permission.name));

    return [
      ...definition.relations.flatMap((relation, relationIndex) =>
        relation.allowedTypes.flatMap((ref, refIndex) =>
          validateTypeRef(ref, definitions, opts, `definitions[${definitionIndex}].relations[${relationIndex}].allowedTypes[${refIndex}]`),
        ),
      ),
      ...definition.permissions.flatMap((permission, permissionIndex) =>
        validateExpr(permission.expr, relations, permissions, `definitions[${definitionIndex}].permissions[${permissionIndex}].expr`),
      ),
    ];
  });
};

const validateTypeRef = (
  ref: TypeRef,
  definitions: Map<string, Definition>,
  opts: ValidateOptions,
  path: string,
): Diagnostic[] => {
  const definition = definitions.get(ref.objectType);
  if (!definition) {
    return opts.allowExternalRefs ? [warning(`External object type ${ref.objectType}`, `${path}.objectType`)] : [error(`Unknown object type ${ref.objectType}`, `${path}.objectType`)];
  }
  if (!ref.subrelation) return [];
  return definition.relations.some((relation) => relation.name === ref.subrelation)
    ? []
    : [error(`Unknown subrelation ${ref.objectType}#${ref.subrelation}`, `${path}.subrelation`)];
};

const validateExpr = (expr: Expr, relations: Set<string>, permissions: Set<string>, path: string): Diagnostic[] => {
  if (expr.kind === "ref") {
    return relations.has(expr.name) || permissions.has(expr.name) ? [] : [error(`Unknown reference ${expr.name}`, path)];
  }
  if (expr.kind === "arrow") {
    if (permissions.has(expr.left)) return [error(`Arrow left side ${expr.left} is a permission, not a relation`, `${path}.left`)];
    return relations.has(expr.left) ? [] : [error(`Unknown arrow relation ${expr.left}`, `${path}.left`)];
  }
  if (expr.kind === "nil") return [];
  return [...validateExpr(expr.left, relations, permissions, `${path}.left`), ...validateExpr(expr.right, relations, permissions, `${path}.right`)];
};

const warnArrowRhsRelations = (
  definition: Definition,
  definitionIndex: number,
  definitions: Map<string, Definition>,
): Diagnostic[] => {
  const relationTargets = new Map(definition.relations.map((relation) => [relation.name, relation.allowedTypes]));
  return definition.permissions.flatMap((permission, permissionIndex) =>
    arrows(permission.expr).flatMap((arrow) => {
      const rhsLooksLikeRelation = relationTargets
        .get(arrow.left)
        ?.some((ref) => definitions.get(ref.objectType)?.relations.some((relation) => relation.name === arrow.right));

      return rhsLooksLikeRelation
        ? [warning(`Arrow right side ${arrow.right} is a relation; prefer a permission`, `definitions[${definitionIndex}].permissions[${permissionIndex}].expr`)]
        : [];
    }),
  );
};

const warnUnusedRelations = (definition: Definition, definitionIndex: number): Diagnostic[] => {
  const used = new Set(definition.permissions.flatMap((permission) => refs(permission.expr)));
  return definition.relations.flatMap((relation, relationIndex) =>
    used.has(relation.name)
      ? []
      : [warning(`Unused relation ${relation.name}`, `definitions[${definitionIndex}].relations[${relationIndex}]`)],
  );
};

const refs = (expr: Expr): string[] => {
  if (expr.kind === "ref") return [expr.name];
  if (expr.kind === "arrow") return [expr.left, expr.right];
  if (expr.kind === "nil") return [];
  return [...refs(expr.left), ...refs(expr.right)];
};

const arrows = (expr: Expr): Extract<Expr, { kind: "arrow" }>[] => {
  if (expr.kind === "arrow") return [expr];
  if (expr.kind === "ref" || expr.kind === "nil") return [];
  return [...arrows(expr.left), ...arrows(expr.right)];
};

const duplicates = (values: string[], path: string, message: string): Diagnostic[] => {
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  values.forEach((value) => (seen.has(value) ? duplicated.add(value) : seen.add(value)));
  return [...duplicated].map((value) => error(`${message}: ${value}`, path));
};

const order = <T>(items: T[], opts: SerializeOptions, key: (item: T) => string): T[] =>
  opts.sort === "alpha" ? [...items].sort((a, b) => key(a).localeCompare(key(b))) : [...items];

const indent = (opts: SerializeOptions): string =>
  opts.indent === undefined || opts.indent === "tab" ? "\t" : typeof opts.indent === "number" ? " ".repeat(opts.indent) : opts.indent;

const definitionId = (definition: Pick<Definition, "prefix" | "name">): string =>
  definition.prefix ? `${definition.prefix}/${definition.name}` : definition.name;

const splitObjectType = (objectType: string): { prefix?: string; localName: string } => {
  const [prefix, name, extra] = objectType.split("/");
  if (name && !extra) return { prefix, localName: name };
  return { localName: objectType };
};

const foldBinary = (kind: BinaryExpr["kind"], first: Expr, second: Expr, rest: Expr[]): Expr =>
  rest.reduce<Expr>((left, right) => ({ kind, left, right }) as BinaryExpr, { kind, left: first, right: second } as BinaryExpr);

const cloneDefinition = (definition: Definition): Definition => ({
  ...definition,
  relations: definition.relations.map(cloneRelation),
  permissions: definition.permissions.map(clonePermission),
});

const cloneRelation = (relation: Relation): Relation => ({
  ...relation,
  allowedTypes: relation.allowedTypes.map((ref) => ({ ...ref })),
});

const clonePermission = (permission: Permission): Permission => ({ ...permission, expr: cloneExpr(permission.expr) });

const cloneExpr = (expr: Expr): Expr => {
  if (expr.kind === "ref" || expr.kind === "arrow" || expr.kind === "nil") return { ...expr };
  return { kind: expr.kind, left: cloneExpr(expr.left), right: cloneExpr(expr.right) };
};

const error = (message: string, path: string): Diagnostic => ({ severity: "error", message, path });
const warning = (message: string, path: string): Diagnostic => ({ severity: "warning", message, path });
