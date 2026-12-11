import assert from "node:assert/strict";
import {coverage} from "../evening-coverage.js";
const staff=["trainer","trainee","solo","support","unset"].map((skill,i)=>({id:i+1,skill}));
const date="2026-12-11";
const day=mode=>({work_date:date,starts:"18:00",ends:"22:00",mode});
const shift=(id,start="18:00",end="22:00")=>({staff_id:id,date,start,end});
const gaps=(mode,shifts)=>coverage(day(mode),shifts,staff).gaps;
assert.deepEqual(gaps("solo",[shift(2)]),[{start:"18:00",end:"22:00",roles:["ワンオペ担当"]}]);
assert.deepEqual(gaps("solo",[shift(3)]),[]);
assert.deepEqual(gaps("training",[shift(1),shift(2)]),[]);
assert.deepEqual(gaps("training",[shift(2),shift(3)])[0].roles,["指導担当"]);
assert.deepEqual(gaps("training",[shift(1,"18:00","20:00"),shift(2)]),[{start:"20:00",end:"22:00",roles:["指導担当"]}]);
assert.deepEqual(gaps("pair",[shift(1),shift(1),shift(2)])[0].roles,["通常スタッフ"]);
assert.deepEqual(gaps("pair",[shift(1),shift(4)]),[]);
assert.deepEqual(gaps("closed",[]),[]);
assert.deepEqual(gaps("solo",[shift(3,"18:00","20:00"),shift(1,"20:00","22:00")]),[]);
assert.deepEqual(gaps("solo",[shift(5,"11:00","15:00")])[0].roles,["ワンオペ担当"]);
console.log("10 evening coverage checks passed");

const busy={...day("pair"),role_counts:{lead:1,support:2,trainer:0,trainee:0}};
const team=[...staff,{id:6,skill:"support"},{id:7,skill:"trainee"}];
assert.deepEqual(coverage(busy,[shift(3)],team).gaps[0].roles,["通常スタッフ 2人"]);
assert.deepEqual(coverage(busy,[shift(3),shift(4),shift(6)],team).gaps,[]);
const training={...day("training"),role_counts:{lead:1,support:0,trainer:1,trainee:2}};
assert.deepEqual(coverage(training,[shift(1),shift(3),shift(7),shift(2,"18:00","20:00")],team).gaps,
  [{start:"20:00",end:"22:00",roles:["新人"]}]);
assert.deepEqual(coverage(training,[shift(1),shift(1),shift(2),shift(7)],team).gaps[0].roles,["責任者"]);
console.log("Custom headcounts, mixed roles and partial shift coverage passed");
