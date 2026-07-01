import type { Expr, PermissionIntent, RelationshipIntent, Schema, Subject } from "./index";

export interface MockAuthz {
  write(intent: RelationshipIntent | readonly RelationshipIntent[]): void;
  check(intent: PermissionIntent): boolean;
  has(intent: RelationshipIntent): boolean;
  relationships(): RelationshipIntent[];
  reset(): void;
}

export const mockAuthz = (schema: Schema, initial: readonly RelationshipIntent[] = []): MockAuthz => {
  const definitions = new Map(schema.definitions.map((definition) => [definition.name, definition]));
  const relationships = new Map<string, RelationshipIntent>();

  const put = (intent: RelationshipIntent) => relationships.set(relationshipKey(intent), cloneRelationship(intent));
  initial.forEach(put);

  const relationSubjects = (resource: { type: string; id: string }, relation: string) =>
    Array.from(relationships.values())
      .filter((item) => item.resource.type === resource.type && item.resource.id === resource.id && item.relation === relation)
      .map((item) => item.subject);

  const checkName = (resource: { type: string; id: string }, name: string, subject: Subject): boolean => {
    const definition = definitions.get(resource.type);
    const permission = definition?.permissions.find((item) => item.name === name);

    if (permission) return evalExpr(resource, permission.expr, subject);

    return relationSubjects(resource, name).some((candidate) => subjectMatches(candidate, subject));
  };

  const subjectMatches = (candidate: Subject, subject: Subject): boolean => {
    if (candidate.wildcard) return candidate.type === subject.type;
    if (!candidate.id) return false;
    if (candidate.relation) return checkName({ type: candidate.type, id: candidate.id }, candidate.relation, subject);
    return candidate.type === subject.type && candidate.id === subject.id && !subject.relation && !subject.wildcard;
  };

  const evalExpr = (resource: { type: string; id: string }, expr: Expr, subject: Subject): boolean => {
    if (expr.kind === "nil") return false;
    if (expr.kind === "ref") return checkName(resource, expr.name, subject);
    if (expr.kind === "union") return evalExpr(resource, expr.left, subject) || evalExpr(resource, expr.right, subject);
    if (expr.kind === "intersection") return evalExpr(resource, expr.left, subject) && evalExpr(resource, expr.right, subject);
    if (expr.kind === "exclusion") return evalExpr(resource, expr.left, subject) && !evalExpr(resource, expr.right, subject);

    const targets = relationSubjects(resource, expr.left).filter((target) => target.id && !target.wildcard);
    const checks = targets.map((target) => checkName({ type: target.type, id: target.id as string }, expr.right, subject));
    return expr.fn === "all" ? checks.length > 0 && checks.every(Boolean) : checks.some(Boolean);
  };

  return {
    write(intent) {
      if (Array.isArray(intent)) intent.forEach(put);
      else put(intent as RelationshipIntent);
    },
    check(intent) {
      return checkName(intent.resource, intent.permission, intent.subject);
    },
    has(intent) {
      return relationships.has(relationshipKey(intent));
    },
    relationships() {
      return Array.from(relationships.values()).map(cloneRelationship);
    },
    reset() {
      relationships.clear();
    },
  };
};

const relationshipKey = ({ resource, relation, subject }: RelationshipIntent): string =>
  `${resource.type}:${resource.id}#${relation}@${subjectKey(subject)}`;

const subjectKey = ({ type, id, relation, wildcard }: Subject): string =>
  wildcard ? `${type}:*` : `${type}:${id ?? ""}${relation ? `#${relation}` : ""}`;

const cloneRelationship = <T extends RelationshipIntent>(intent: T): T => ({
  ...intent,
  resource: { ...intent.resource },
  subject: { ...intent.subject },
});
