type Assignment = {store_id:number; role:string; active:boolean};
type Roster = {id:number; active:boolean; auth_user_id:string|null; display_name:string; staff_store_assignments:Assignment[]};
type Approval = {staff_id:number; state:string; expires_at:string; expected_name:string; expected_roles:Record<string,string>};

export function storeRoles(person:Roster) {
  return Object.fromEntries(person.staff_store_assignments.filter(a=>a.active).map(a=>[a.store_id, a.role]));
}

// Only a server-approved delivery can be initiated here. The operator cannot choose
// a recipient, substitute another account or request a different set of roles.
export function canDeliver(person:Roster, approval:Approval|undefined, allowed:number[], now=Date.now()) {
  if (!approval || !person.active || person.auth_user_id || person.id!==approval.staff_id ||
      person.display_name!==approval.expected_name || approval.state!=="ready" ||
      !(Date.parse(approval.expires_at)>now)) return false;
  const entries = Object.entries(storeRoles(person));
  return entries.length>0 && entries.length===Object.keys(approval.expected_roles).length &&
    entries.every(([id,role])=>allowed.includes(Number(id)) && ["manager","owner"].includes(role) &&
      approval.expected_roles[id]===role);
}
