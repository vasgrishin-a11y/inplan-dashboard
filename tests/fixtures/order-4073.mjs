// Реконструкция ТОЛЬКО шести строк, предоставленных пользователем, не выгрузка БД.
export const fixture4073 = [
  { oid:'A.2.D', type:'procurement', pl:'LI_PR1_PNOC', vd:'LI_PR1_PNOC', v:210, r:0 },
  { oid:'A.2.C', type:'movement', fr:'LI_PR1_PNOC', to:'LI_OT_Ekat', tm:'Rail', v:210, r:2324 },
  { oid:'A.2.B', type:'stock', pl:'LI_OT_Ekat', v:202, r:0 },
  { oid:'A.2.A', type:'movement', fr:'LI_OT_Ekat', to:'LI_FS_66413', tm:'Truck', v:202, r:475 },
  { oid:'A.1.B', type:'movement', fr:'LI_OT_Ekat', to:'LI_FS_66413', tm:'Truck', v:8, r:475 },
  { oid:'A.1.A', type:'stock', pl:'LI_FS_66413', v:8, r:0 },
].map(r => ({ o:4073, p:0, pr:'LI_DF', dp:3, pl:'', vd:'', fr:'', to:'', tm:'', ...r, cost:r.r*r.v }));

