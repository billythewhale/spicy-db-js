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

export interface TypeRefToken<Type extends string = string, Subrelation extends string | undefined = undefined, Wildcard extends boolean = false> {
  readonly __spicedbTypeRef: TypeRef;
  readonly __type?: Type;
  readonly __subrelation?: Subrelation;
  readonly __wildcard?: Wildcard;
}

export interface ExprToken {
  readonly __spicedbExpr: Expr;
  or(...items: ExprLike[]): ExprToken;
  and(...items: ExprLike[]): ExprToken;
  sub(item: ExprLike): ExprToken;
  [arrowTarget: string]: any;
}

export type ExprLike = ExprToken | Expr | string;

export interface RelationSpec<Refs extends readonly TypeRefToken<any, any, any>[] = readonly TypeRefToken<any, any, any>[]> {
  readonly __spicedbRelation: true;
  readonly refs: Refs;
}

export type SchemaSpec = Record<string, unknown>;

export interface DefinitionConfig<S extends SchemaSpec = any> {
  relations?: (ctx: { t: TypeRegistry<S> }) => Record<string, RelationSpec>;
  permissions?: (ctx: { t: TypeRegistry<S>; r: ExprRegistry; p: ExprRegistry }) => Record<string, ExprLike>;
  doc?: string;
}

export type DefSpec<Config extends DefinitionConfig<any> = DefinitionConfig<any>> = Config & { readonly __spicedbDef: true };
export type DefinitionInput<S extends SchemaSpec = any> = DefinitionConfig<S> | DefSpec;

type AnyTypeRef = TypeRefToken<string, undefined, false> &
  { all(): TypeRefToken<string, undefined, true> } &
  Record<string, TypeRefToken<string, string, false>>;

type IsAny<T> = 0 extends 1 & T ? true : false;

export type TypeRegistry<S extends SchemaSpec> = IsAny<S> extends true
  ? Record<string, AnyTypeRef>
  : {
      [K in keyof S & string]: TypeRefToken<K> &
        { all(): TypeRefToken<K, undefined, true> } &
        { [R in RelationNames<S[K]> & string]: TypeRefToken<K, R> };
    };

export type ExprRegistry = Record<string, ExprToken>;

export type BuiltSchema<S extends SchemaSpec> = Schema & {
  helpers(): SchemaHelpers<S>;
};

export type SchemaHelpers<S extends SchemaSpec> = {
  [K in keyof S & string]: ObjectFactory<S, K>;
};

export type ObjectFactory<S extends SchemaSpec, Type extends keyof S & string> = {
  (id: string): ObjectHandle<S, Type>;
  new: (id: string) => ObjectIntent<Type>;
  all(): WildcardSubject<Type>;
};

export type ObjectHandle<S extends SchemaSpec, Type extends keyof S & string> = SubjectObject<Type> &
  RelationHandles<S, Type> &
  PermissionHandles<S, Type>;

export type RelationHandles<S extends SchemaSpec, Type extends keyof S & string> = {
  [R in RelationNames<S[Type]> & string]: RelationHandle<Type, R, AllowedSubjects<RelationMap<S[Type]>[R]>>;
};

export type PermissionHandles<S extends SchemaSpec, Type extends keyof S & string> = {
  [P in PermissionNames<S[Type]> & string]: PermissionHandle<Type, P>;
};

export interface SubjectObject<Type extends string = string> {
  readonly __spicedbSubject: Subject;
  readonly type: Type;
  readonly id: string;
}

export interface SubjectSet<Type extends string = string, Relation extends string = string> {
  readonly __spicedbSubject: Subject;
  readonly type: Type;
  readonly id: string;
  readonly relation: Relation;
}

export interface WildcardSubject<Type extends string = string> {
  readonly __spicedbSubject: Subject;
  readonly type: Type;
  readonly wildcard: true;
}

export interface RelationHandle<ResourceType extends string, Relation extends string, AllowedSubject> extends SubjectSet<ResourceType, Relation> {
  add(subject: AllowedSubject): RelationshipIntent<ResourceType, Relation>;
  new: (subject: AllowedSubject) => RelationshipIntent<ResourceType, Relation>;
}

export interface PermissionHandle<ResourceType extends string, Permission extends string> {
  ask(subject: SubjectLike): PermissionIntent<ResourceType, Permission>;
  askPermission(subject: SubjectLike): PermissionIntent<ResourceType, Permission>;
}

export interface Subject {
  type: string;
  id?: string;
  relation?: string;
  wildcard?: boolean;
}

export type SubjectLike = { readonly __spicedbSubject: Subject };

export interface ObjectIntent<Type extends string = string> {
  op: "object.new";
  object: { type: Type; id: string };
}

export interface RelationshipIntent<ResourceType extends string = string, Relation extends string = string> {
  op: "relationship.add";
  resource: { type: ResourceType; id: string };
  relation: Relation;
  subject: Subject;
}

export interface PermissionIntent<ResourceType extends string = string, Permission extends string = string> {
  op: "permission.check";
  resource: { type: ResourceType; id: string };
  permission: Permission;
  subject: Subject;
}

type ConfigOf<D> = D extends DefSpec<infer Config> ? Config : D;
type RelationMap<D> = ConfigOf<D> extends { relations?: (...args: any[]) => infer R } ? R : {};
type PermissionMap<D> = ConfigOf<D> extends { permissions?: (...args: any[]) => infer P } ? P : {};
type RelationNames<D> = keyof RelationMap<D>;
type PermissionNames<D> = keyof PermissionMap<D>;
type AllowedSubjects<Spec> = Spec extends RelationSpec<infer Refs> ? SubjectForTypeRef<Refs[number]> : SubjectLike;
type SubjectForTypeRef<Ref> = Ref extends TypeRefToken<infer Type, infer Subrelation, infer Wildcard>
  ? Wildcard extends true
    ? WildcardSubject<Type>
    : Subrelation extends undefined
      ? SubjectObject<Type>
      : Subrelation extends string
        ? SubjectSet<Type, Subrelation>
        : SubjectObject<Type>
  : SubjectLike;

const namePattern = /^[a-z][a-z0-9_]*$/;
const reserved = new Set(["definition", "caveat", "relation", "permission", "with", "nil"]);
const binaryOps = {
  union: "+",
  intersection: "&",
  exclusion: "-",
} as const;

type BinaryExpr = Extract<Expr, { kind: keyof typeof binaryOps }>;

type DefinitionMember = Relation | Permission;

export function def(): DefSpec<{}>;
export function def<const Relations extends Record<string, RelationSpec>, const Permissions extends Record<string, ExprLike>>(config: {
  relations?: (ctx: { t: TypeRegistry<any> }) => Relations;
  permissions?: (ctx: { t: TypeRegistry<any>; r: ExprRegistry; p: ExprRegistry }) => Permissions;
  doc?: string;
}): DefSpec<{
  relations?: (ctx: { t: TypeRegistry<any> }) => Relations;
  permissions?: (ctx: { t: TypeRegistry<any>; r: ExprRegistry; p: ExprRegistry }) => Permissions;
  doc?: string;
}>;
export function def(config: DefinitionConfig = {}): DefSpec {
  return { __spicedbDef: true, ...config };
}

export const relation = <const Refs extends readonly TypeRefToken<any, any, any>[]>(...refs: Refs): RelationSpec<Refs> => ({
  __spicedbRelation: true,
  refs,
});

export const refs = <Fn extends (t: TypeRegistry<any>) => readonly TypeRefToken<any, any, any>[]>(fn: Fn): Fn => fn;

export const schema = <const Spec extends Record<string, DefinitionInput<Spec>>>(spec: Spec): BuiltSchema<Spec> => {
  const t = typeRegistry();
  const definitions = Object.entries(spec).map(([name, input]) => {
    const config = normalizeDefinitionConfig(input);
    const relationEntries = Object.entries(config.relations?.({ t }) ?? {});
    const r = exprRegistry();
    const p = exprRegistry();
    const permissionEntries = Object.entries(config.permissions?.({ t, r, p }) ?? {});

    return {
      kind: "definition" as const,
      name,
      doc: config.doc,
      relations: relationEntries.map(([relationName, spec]) => ({
        kind: "relation" as const,
        name: relationName,
        allowedTypes: spec.refs.map((ref) => ref.__spicedbTypeRef),
      })),
      permissions: permissionEntries.map(([permissionName, expr]) => ({
        kind: "permission" as const,
        name: permissionName,
        expr: toExpr(expr),
      })),
    };
  });

  return {
    definitions,
    helpers: () => helpers(definitions) as SchemaHelpers<Spec>,
  };
};

export const serialize = (schema: Schema, opts: SerializeOptions = {}): string => {
  const definitions = order(schema.definitions, opts, (definition) => definitionId(definition)).map((definition) =>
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
  const used = new Set(definition.permissions.flatMap((permission) => exprRefs(permission.expr)));
  return definition.relations.flatMap((relation, relationIndex) =>
    used.has(relation.name)
      ? []
      : [warning(`Unused relation ${definitionId(definition)}#${relation.name}`, `definitions[${definitionIndex}].relations[${relationIndex}]`)],
  );
};

const exprRefs = (expr: Expr): string[] => {
  if (expr.kind === "ref") return [expr.name];
  if (expr.kind === "arrow") return [expr.left, expr.right];
  if (expr.kind === "nil") return [];
  return [...exprRefs(expr.left), ...exprRefs(expr.right)];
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
  return Array.from(duplicated).map((value) => error(`${message}: ${value}`, path));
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

const normalizeDefinitionConfig = (input: DefinitionInput): DefinitionConfig => input;

const typeRegistry = (): TypeRegistry<any> =>
  new Proxy(
    {},
    {
      get: (_, type) => (typeof type === "string" ? typeToken(type) : undefined),
    },
  ) as TypeRegistry<any>;

const typeToken = (objectType: string): TypeRefToken =>
  new Proxy(
    { __spicedbTypeRef: { objectType } },
    {
      get: (target, prop) => {
        if (prop === "all") return () => ({ __spicedbTypeRef: { objectType, wildcard: true } });
        if (prop in target) return target[prop as keyof typeof target];
        return typeof prop === "string" ? { __spicedbTypeRef: { objectType, subrelation: prop } } : undefined;
      },
    },
  ) as TypeRefToken;

const exprRegistry = (): ExprRegistry =>
  new Proxy(
    {},
    {
      get: (_, name) => (typeof name === "string" ? exprToken({ kind: "ref", name }, name) : undefined),
    },
  ) as ExprRegistry;

const exprToken = (expr: Expr, arrowLeft?: string): ExprToken =>
  new Proxy(
    { __spicedbExpr: expr },
    {
      get: (target, prop) => {
        if (prop === "__spicedbExpr") return target.__spicedbExpr;
        if (prop === "or") return (...items: ExprLike[]) => exprToken(foldExpr("union", [expr, ...items.map(toExpr)]));
        if (prop === "and") return (...items: ExprLike[]) => exprToken(foldExpr("intersection", [expr, ...items.map(toExpr)]));
        if (prop === "sub") return (item: ExprLike) => exprToken({ kind: "exclusion", left: expr, right: toExpr(item) });
        return arrowLeft && typeof prop === "string" ? exprToken({ kind: "arrow", left: arrowLeft, right: prop }) : undefined;
      },
    },
  ) as ExprToken;

const toExpr = (value: ExprLike): Expr => {
  if (typeof value === "string") return { kind: "ref", name: value };
  if ("__spicedbExpr" in value) return cloneExpr(value.__spicedbExpr);
  return cloneExpr(value);
};

const foldExpr = (kind: BinaryExpr["kind"], items: Expr[]): Expr => {
  if (items.length === 0) return { kind: "nil" };
  return items.slice(1).reduce((left, right) => ({ kind, left, right }) as BinaryExpr, items[0]);
};

const helpers = (definitions: Definition[]): unknown => {
  const byName = new Map(definitions.map((definition) => [definition.name, definition]));
  return new Proxy(
    {},
    {
      get: (_, type) => {
        if (typeof type !== "string") return undefined;
        const factory = ((id: string) => objectHandle(byName, type, id)) as ObjectFactory<any, string>;
        factory.new = (id: string) => ({ op: "object.new", object: { type, id } });
        factory.all = () => ({ __spicedbSubject: { type, wildcard: true }, type, wildcard: true });
        return factory;
      },
    },
  );
};

const objectHandle = (definitions: Map<string, Definition>, type: string, id: string): unknown => {
  const definition = definitions.get(type);
  const relations = new Set(definition?.relations.map((relation) => relation.name));
  const permissions = new Set(definition?.permissions.map((permission) => permission.name));

  return new Proxy(
    { __spicedbSubject: { type, id }, type, id },
    {
      get: (target, prop) => {
        if (prop in target) return target[prop as keyof typeof target];
        if (typeof prop !== "string") return undefined;
        if (relations.has(prop)) return relationHandle(type, id, prop);
        if (permissions.has(prop)) return permissionHandle(type, id, prop);
        return undefined;
      },
    },
  );
};

const relationHandle = (type: string, id: string, relation: string): RelationHandle<string, string, SubjectLike> => {
  const subject = { type, id, relation };
  const add = (input: SubjectLike) => ({
    op: "relationship.add" as const,
    resource: { type, id },
    relation,
    subject: input.__spicedbSubject,
  });

  return { __spicedbSubject: subject, type, id, relation, add, new: add };
};

const permissionHandle = (type: string, id: string, permission: string): PermissionHandle<string, string> => {
  const ask = (input: SubjectLike) => ({
    op: "permission.check" as const,
    resource: { type, id },
    permission,
    subject: input.__spicedbSubject,
  });

  return { ask, askPermission: ask };
};

const error = (message: string, path: string): Diagnostic => ({ severity: "error", message, path });
const warning = (message: string, path: string): Diagnostic => ({ severity: "warning", message, path });
