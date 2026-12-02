export const roleNames = {
  owner: "建立者", editor: "可編輯旅伴", participant: "互動旅伴", viewer: "唯讀訪客"
};
export const canPlan = role => role === "owner" || role === "editor";
export const canCopyTrip = (session,role) => !!session?.canCreate && canPlan(role);
export const canInteract = role => canPlan(role) || role === "participant";
export const roleRank = { viewer: 0, participant: 1, editor: 2, owner: 3 };
export function assignableRoles(manager, current, self = false) {
  if (self || current === "owner") return [];
  if (manager === "owner") return ["viewer", "participant", "editor"];
  if (manager === "editor" && (current === "viewer" || current === "participant")) return ["viewer", "participant"];
  return [];
}
export const canManagePost = (role, member, post) =>
  canPlan(role) || (role === "participant" && !!member && post?.member === member);
export const canManageExpense = (role, member, expense) =>
  canPlan(role) || (role === "participant" && !!member && expense?.payer === member);
export const canCheckTask = (role, member, task) =>
  canPlan(role) || (role === "participant" && !!member && task?.member === member);

export function maySave(role, member, doc, ops) {
  if (canPlan(role)) return true;
  if (role !== "participant" || !member || !ops.length) return false;
  return ops.every(op => {
    if (op?.k === "tasks" && op.field === "done" && typeof op.to === "boolean") {
      return doc.tasks.some(task => task.id === op.id && task.member === member);
    }
    if (op?.k === "expenses") {
      const existing = doc.expenses.find(expense => expense.id === op.id);
      if (!op.field && op.from === null && op.to?.id === op.id && op.to.payer === member)
        return !existing || JSON.stringify(existing) === JSON.stringify(op.to);
      if (!op.field && op.to === null && op.from?.id === op.id && op.from.payer === member)
        return !existing || existing.payer === member;
      return existing?.payer === member && ["title","amount","date","category","who","stop"].includes(op.field);
    }
    if (op?.k === "favorites" && !op.field && op.from === null && op.to?.id === op.id && op.to.recommendedBy === member) {
      const existing = doc.favorites.find(place => place.id === op.id);
      return !existing || JSON.stringify(existing) === JSON.stringify(op.to);
    }
    return false;
  });
}
