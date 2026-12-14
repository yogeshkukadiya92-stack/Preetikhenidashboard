import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeCourse,patientGroups} from '../src/data/panchCourses.js';
import {enrollmentBalance} from '../src/data/carePrograms.js';

const main = {id:'a',patientName:'Test Person',name:'Therapy',program:'panchakarma',
  fee:7000,openingPaidAmount:1000,totalSessions:7,paymentEntries:[{id:'1',amount:2000}],
  treatmentDays:[10,11,12].map(d=>({date:'2026-12-'+d,staff:'Notes'}))};
const copy = {...main,id:'b',totalSessions:1,treatmentDays:[{date:'2026-12-11',staff:'More'}],paymentEntries:[]};
const last = {...copy,id:'c',treatmentDays:[{date:'2026-12-14',staff:'Day 4'}],paymentEntries:[{id:'2',amount:1000}]};
test('same date counts once, separate notes and original rows survive, opening amount counts once',()=>{
  const merged = mergeCourse(main,[last,copy],[],[]);
  assert.deepEqual(merged.treatmentDays.map(d=>d.date.slice(-2)),['10','11','12','14']);
  assert.equal(merged.treatmentDays[1].treatment,'Notes · More');
  assert.deepEqual(merged.mergeHistory[0].originals,[main,last,copy]);
  assert.deepEqual(enrollmentBalance(merged,[]),{received:4000,pending:3000});
});
test('different patients, services and linked transactions cannot be silently merged',()=>{
  const a={...main,clientId:'1'}, b={...copy,clientId:'2'};
  assert.equal(patientGroups([a,b]).length,2);
  assert.throws(()=>mergeCourse(a,[b],[],[]));
  assert.throws(()=>mergeCourse(main,[{...copy,name:'Other'}],[],[]));
  assert.throws(()=>mergeCourse(main,[copy],[{careEnrollmentId:'b'}],[]));
  assert.throws(()=>mergeCourse(main,[copy],[],[{enrollmentId:'b'}]));
});
