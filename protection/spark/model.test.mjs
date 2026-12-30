import test from 'node:test';import assert from 'node:assert/strict';import {createRequire}from'node:module';import vm from 'node:vm';import fs from 'node:fs';
import {view,differences,makeUpdates,equal,projectTeamSale}from'./model.mjs';
const require=createRequire(import.meta.url),{convert}=require('./admin.cjs');
const sale={id:'s1',mgr:'ilya',stockNo:'BM-001',sum:100,margin:20,type:'Безнал',status:'Закрыта',ts:1};
test('Spark migration preserves financial fields, activity, plans and stable IDs',()=>{const legacy={sales:[sale],activity:[{mgr:'ilya',date:'2026-11-27',found:2}],plans:{'ilya_2026-11':{margin:30,av:1}}};const migrated=convert(legacy);assert.deepEqual(view(migrated.profiles),legacy);assert.equal(migrated.claims.stockNo['BM-001'].id,'s1');});
test('stale edits fail while unrelated manager records do not conflict',()=>{const profiles=convert({sales:[sale]}).profiles;const after={sales:[{...sale,sum:110}],activity:[],plans:{}};const changes=differences(view(profiles),after);const good=makeUpdates(profiles,{stockNo:{'BM-001':{profile:'ilya',id:'s1'}}},changes,{uid:'u',profile:'ilya'},'operation1',1);assert.equal(good['spark/profiles/ilya/sales/s1/versions/1'].payload.sum,110);profiles.ilya.sales.s1.versions[0].payload.sum=200;assert.throws(()=>makeUpdates(profiles,{},changes,{uid:'u',profile:'ilya'},'operation1',1),/изменена/);});
test('moving sale to another profile is rejected',()=>{assert.throws(()=>differences({sales:[sale]},{sales:[{...sale,mgr:'artg'}]}),/Перенос/);});
test('migration refuses repeated vehicle identifiers without deleting either sale',()=>{assert.throws(()=>convert({sales:[sale,{...sale,id:'s2',mgr:'artg'}]}),/Duplicate vehicle/);});
test('Spark page compiles and has no callable functions, legacy endpoint or PIN access',()=>{const html=fs.readFileSync(new URL('./index.html',import.meta.url),'utf8');new vm.Script(html.match(/<script>([\s\S]*?)<\/script>/)[1]);assert.ok(html.includes('Скачать резервную копию'));assert.ok(!html.includes('BOSS_PIN'));const auth=fs.readFileSync(new URL('./auth.js',import.meta.url),'utf8');assert.ok(!auth.includes('httpsCallable'));assert.ok(!auth.includes('firebase-functions'));});
function protectedPage(){
 const html=fs.readFileSync(new URL('./index.html',import.meta.url),'utf8'),elements=new Map(),listeners={},windowListeners={};
 const el=id=>{if(!elements.has(id))elements.set(id,{value:'',style:{},classList:{add(){},remove(){},toggle(){}},focus(){},replaceChildren(){},querySelector:()=>({textContent:''}),querySelectorAll:()=>[],textContent:''});return elements.get(id);};
 const context=vm.createContext({document:{getElementById:el,addEventListener:(name,fn)=>listeners[name]=fn,querySelectorAll:()=>[]},window:{addEventListener:(name,fn)=>windowListeners[name]=fn},sessionStorage:{getItem(){return null;},setItem(){}},crypto:{randomUUID:()=> 'test-operation-id'},setTimeout(){},setInterval(){},console,confirm:()=>true});
 vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/\ninit\(\);\s*$/,''),context);
 return {el,context,listeners,windowListeners,run:s=>vm.runInContext(s,context)};
}
test('protected page keeps current month totals for every manager and historical selector for owner',()=>{
 const c=protectedPage();c.run(`today=()=> '2026-11-27';db.sales=MANAGERS.flatMap(m=>[{mgr:m.id,status:'Закрыта',type:'Безнал',date:'2026-10-19',shipDate:'2026-11-24',sum:100,margin:30},{mgr:m.id,status:'Закрыта',type:'Безнал',date:'2026-07-01',sum:900,margin:300}]);`);
 c.el('month-filter').value='2026-07';
 for(const id of ['ilya','filip','artg','arts','vlad','felix']){c.run(`renderMyMetrics('${id}')`);assert.ok(c.el('my-metrics').innerHTML.includes('<div class="m-v">₽100</div><div class="m-l">Оборот</div>'));assert.equal(c.run(`calcKpd('${id}').rev`),900);}
});
test('protected page refuses a save under another profile',async()=>{
 const c=protectedPage();c.context.api={getIdentity:()=>({profile:'ilya'}),save:()=>{throw Error('must not call');}};
 c.run("secureAuth=api;currentUser='artg'");assert.equal(await c.run('saveDB(()=>{})'),false);assert.ok(c.el('protection-message').textContent.includes('свой профиль'));
});
test('migration verification tolerates Firebase reordering same-day activity records',()=>{
 const source={sales:[sale],activity:[{mgr:'ilya',date:'2026-11-27',found:2},{mgr:'artg',date:'2026-11-27',found:3}],plans:{}};
 const state=convert(source);const reordered=Object.fromEntries(Object.entries(state.profiles).reverse());assert.ok(equal(view(state.profiles),view(reordered)));
});
test('public start page shows all seven profile cards without reading cached financial metrics',()=>{
 const c=protectedPage();c.run("calcKpd=()=>{throw Error('Public landing must not render financial data');};db.sales=[{mgr:'ilya',client:'PRIVATE_BUYER',sum:9876543}];buildLogin();");
 const html=c.el('login-list').innerHTML;for(const name of ['Илья','Филипп','Артем Г','Артем Ш','Влад','Феликс','Руководитель'])assert.ok(html.includes(name),name);assert.equal((html.match(/class="mgr-card"/g)||[]).length,7);assert.ok(!html.includes('PRIVATE_BUYER'));assert.ok(!html.includes('9876543'));assert.equal(c.run('currentUser'),null);
});
test('choosing an anonymous profile opens its personal login form without opening a cabinet',()=>{
 const c=protectedPage();c.run("chooseProfile('boss')");assert.equal(c.run('currentUser'),null);assert.equal(c.el('login-subtitle').textContent,'Вход: Руководитель');assert.ok(c.el('login-list').innerHTML.includes('auth-remember'));assert.ok(!c.el('login-list').innerHTML.includes('boss-pin'));
});
test('a remembered manager cannot open another manager or the boss using a public card',()=>{
 const c=protectedPage();c.context.api={getIdentity:()=>({profile:'ilya'})};c.run("secureAuth=api;buildMgr=()=>{throw Error('Must not open another profile');};chooseProfile('artg')");assert.equal(c.run('currentUser'),null);assert.ok(c.el('auth-message').textContent.includes('Илья'));c.run("chooseProfile('boss')");assert.equal(c.run('currentUser'),null);
});
test('a remembered owner can inspect a manager while retaining owner identity',()=>{
 const c=protectedPage();c.context.api={getIdentity:()=>({profile:'boss'})};c.run("secureAuth=api;buildBoss=()=>{};bossOpenMgr=id=>{openedManager=id;};chooseProfile('arts')");assert.equal(c.run('currentUser'),'boss');assert.equal(c.run('openedManager'),'arts');
});
test('returning to profiles preserves a remembered manager session and reopens own cabinet',()=>{
 const c=protectedPage();c.context.api={getIdentity:()=>({profile:'ilya'}),logout:()=>{throw Error('Home must not sign out');}};c.run("secureAuth=api;buildMgr=()=>{};chooseProfile('ilya');goStartScreen()");assert.equal(c.run('currentUser'),null);assert.equal(c.el('login-subtitle').textContent,'Выберите свой профиль');c.run("chooseProfile('ilya')");assert.equal(c.run('currentUser'),'ilya');
});
test('the original financial summary is available on the authenticated owner start page',()=>{
 const c=protectedPage();c.context.api={getIdentity:()=>({profile:'boss'})};c.run('secureAuth=api;buildLogin()');assert.ok(c.el('login-list').innerHTML.includes('Команда — маржа'));assert.ok(c.el('login-list').innerHTML.includes('Руководитель'));
});
test('every manager drill-down reconciles to the same monthly KPIs including shipment dates, AV and bonuses',()=>{
 const c=protectedPage();c.run(`db.sales=MANAGERS.flatMap(m=>[
 {id:m.id+'a',mgr:m.id,status:'Закрыта',type:'Безнал',date:'2026-10-19',shipDate:'2026-11-24',sum:100,margin:30,bonus:10},
 {id:m.id+'b',mgr:m.id,status:'Закрыта',type:'Лизинг',date:'2026-11-02',sum:200,margin:-20,bonus:5},
 {id:m.id+'c',mgr:m.id,status:'Закрыта',type:'АВ',date:'2026-11-03',sum:40,margin:40,bonus:7},
 {id:m.id+'d',mgr:m.id,status:'Закрыта',type:'Безнал',date:'2026-10-02',sum:900,margin:90,bonus:9},
 {id:m.id+'e',mgr:m.id,status:'В работе',type:'Безнал',date:'2026-07-01',sum:700,margin:70},
 {id:m.id+'f',mgr:m.id,status:'Аванс получен',type:'Безнал',date:'2026-08-01',sum:800,margin:80},
 {id:m.id+'g',mgr:m.id,status:'Отменена',type:'Безнал',date:'2026-11-01',sum:999,margin:99}]);
 db.activity=MANAGERS.flatMap(m=>[{mgr:m.id,date:'2026-11-01',newc:5,rep:3,book:4,ads:2,upd:1},{mgr:m.id,date:'2026-10-01',newc:100,rep:100,book:100,ads:100}]);`);
 for(const id of ['ilya','filip','artg','arts','vlad','felix'])for(const [kind,key]of Object.entries({sales:'cnt',revenue:'rev',margin:'margin',av:'marginAV',avCount:'cntAV',bonus:'bonus',contacts:'contacts',bookings:'bookings',ads:'ads',open:'openDeals'})){
  const detail=c.run(`managerMetricDetails(db,'${id}','${kind}','2026-11')`);assert.equal(detail.total,c.run(`calcKpd('${id}','2026-11').${key}`),id+' '+kind);assert.ok(detail.records.every(r=>r.mgr===id));
 }
});
test('deal drill-downs include all contributors, rather than only the four preview sales',()=>{
 const c=protectedPage();c.run("db.sales=Array.from({length:12},(_,i)=>({id:'s'+i,mgr:'filip',status:'Закрыта',type:'Безнал',date:'2026-11-01',sum:100,margin:10}));");const model=c.run("managerMetricDetails(db,'filip','sales','2026-11')");assert.equal(model.total,12);assert.equal(model.records.length,12);
});
test('empty activity is zero and unpaid reimbursements retain their all-time scope',()=>{
 const c=protectedPage();assert.equal(c.run("managerMetricDetails(db,'ilya','days','2026-11').total"),0);c.run("db.sales=[{mgr:'ilya',date:'2026-07-01',reimburse:50,reimbursed:false},{mgr:'ilya',date:'2026-11-01',reimburse:80,reimbursed:true},{mgr:'artg',reimburse:900}]");assert.equal(c.run("managerMetricDetails(db,'ilya','reimburse','2026-11').total"),50);assert.equal(c.run("managerMetricDetails(db,'ilya','reimburse','2026-11').allPeriods"),true);
});
test('drill-down HTML escapes buyer names and report comments',()=>{
 const c=protectedPage();c.run(`db.sales=[{mgr:'ilya',status:'Закрыта',type:'Безнал',date:'2026-11-01',client:'<img src=x onerror=alert(1)>',tech:'Truck',sum:100,margin:10}];db.activity=[{mgr:'ilya',date:'2026-11-01',newc:1,comm:'<script>bad()</script>'}];`);const sale=c.run("renderManagerMetricDetails(managerMetricDetails(db,'ilya','sales','2026-11'))"),report=c.run("renderManagerMetricDetails(managerMetricDetails(db,'ilya','contacts','2026-11'))");assert.ok(!sale.includes('<img'));assert.ok(sale.includes('&lt;img'));assert.ok(!report.includes('<script>'));assert.ok(report.includes('&lt;script&gt;'));
});
test('a manager cannot open another employees metric details even by invoking its handler',()=>{
 const c=protectedPage();c.context.api={getIdentity:()=>({profile:'ilya'})};c.run("secureAuth=api;currentUser='ilya';managerMetricDetails=()=>{throw Error('Foreign data must not be read');};showManagerMetric('artg','sales','2026-11');");assert.ok(c.el('protection-message').textContent.includes('Нет доступа'));
});
test('team finance separates sales, AV, halves of the month, company margins and all-time debts',()=>{
 const c=protectedPage();c.run(`db.sales=[
 {mgr:'ilya',status:'Закрыта',company:'КТ',type:'Безнал',date:'2026-11-01',sum:100,margin:30,bonus:10,investorShare:5,reimburse:20},
 {mgr:'filip',status:'Закрыта',company:'АС',type:'Лизинг',date:'2026-10-17',shipDate:'2026-11-15',sum:200,margin:50,bonus:15,investorShare:7},
 {mgr:'artg',status:'Закрыта',company:'КТ',type:'Безнал',date:'2026-11-16',sum:300,margin:60,bonus:20},
 {mgr:'arts',status:'Закрыта',type:'АВ',date:'2026-11-20',sum:40,margin:40,bonus:8},
 {mgr:'vlad',status:'Отменена',type:'Безнал',date:'2026-11-02',sum:900,margin:900,bonus:900},
 {mgr:'felix',status:'В работе',type:'Безнал',date:'2026-10-01',ts:2000000000000-15*86400000},
 {mgr:'ilya',status:'Аванс получен',type:'Безнал',date:'2026-10-02',ts:2000000000000-14*86400000},
 {mgr:'ilya',status:'Закрыта',type:'Безнал',date:'2026-10-01',sum:999,bonus:999,reimburse:30}];`);
 for(const [key,total]of Object.entries({revenue:600,sales:3,margin:140,marginKT:90,marginAS:50,av:40,bonus:53,asShareFirst:0,asShareSecond:50,investor:12,reimburse:50,open:2,stale:1}))assert.equal(c.run(`teamFinanceMetric(db,'${key}','2026-11',2000000000000).total`),total,key);
 const html=c.run("renderManagerMetricDetails(teamFinanceMetric(db,'bonus','2026-11',2000000000000))");assert.ok(html.includes('Вся команда'));assert.ok(html.includes('<th>Менеджер</th>'));assert.ok(html.includes('Филипп'));assert.ok(!html.includes('openEditModal'));
});
test('shared financial projection omits private contact details, purchase prices and history',()=>{
 const state=convert({sales:[{...sale,purchase:70,contactPhone:'PRIVATE_PHONE',contactName:'PRIVATE_CONTACT',comm:'PRIVATE_COMMENT'}],activity:[],plans:{}});
 return import('./model.mjs').then(({buildTeamView,teamFinanceData})=>{const projection=buildTeamView(state.profiles),shared=teamFinanceData(projection);assert.equal(shared.sales[0].sum,100);assert.equal(shared.sales[0].purchase,undefined);assert.equal(shared.sales[0].contactPhone,undefined);assert.equal(shared.sales[0].comm,undefined);assert.ok(!JSON.stringify(projection).includes('PRIVATE_'));assert.equal(view(state.profiles).sales[0].purchase,70);assert.throws(()=>teamFinanceData({}),/подключается/);});
});
test('shared review cannot be opened without a verified active identity',()=>{
 const c=protectedPage();c.run('openTeamFinance()');assert.equal(c.run('currentUser'),null);assert.ok(c.el('protection-message').textContent.includes('войдите'));assert.ok(!c.el('login-list').innerHTML);
});
test('a read-only team filter limits displayed sales and plans without changing the signed-in profile',()=>{
 const c=protectedPage();c.run("currentUser='ilya';db.sales=[{mgr:'ilya',sum:10},{mgr:'filip',sum:20}];db.plans={'ilya_2026-11':{margin:1},'filip_2026-11':{margin:2}};");const filtered=c.run("filterTeamFinance(db,'filip')");assert.equal(filtered.sales.length,1);assert.equal(filtered.sales[0].sum,20);assert.deepEqual(Object.keys(filtered.plans),['filip_2026-11']);assert.equal(c.run('currentUser'),'ilya');assert.equal(c.run('db.sales.length'),2);
});
test('a status transition resets staleness without changing creation time or financial fields and can be retried',()=>{
 const before={...sale,status:'В работе'},profiles=convert({sales:[before]}).profiles,after={...before,status:'Аванс получен'},changes=[{profile:'ilya',kind:'sales',id:before.id,before,after}],actor={uid:'u',profile:'ilya'};
 const updates=makeUpdates(profiles,{stockNo:{'BM-001':{profile:'ilya',id:'s1'}}},changes,actor,'status-op',5000);
 const row=updates['spark/profiles/ilya/sales/s1/versions/1'];assert.equal(row.payload.statusChangedAt,5000);assert.equal(row.payload.ts,before.ts);assert.equal(row.payload.sum,before.sum);assert.equal(row.payload.margin,before.margin);assert.equal(updates['spark/teamView/sales/ilya/s1'].statusChangedAt,5000);assert.equal(after.statusChangedAt,undefined);
 profiles.ilya.sales.s1.head=1;profiles.ilya.sales.s1.versions[1]=row;assert.deepEqual(makeUpdates(profiles,{},changes,actor,'status-op',9999),{});
 const edit={...row.payload,sum:120,statusChangedAt:99999};const next=makeUpdates(profiles,{},[{profile:'ilya',kind:'sales',id:'s1',before:row.payload,after:edit}],actor,'price-op',6000);assert.equal(next['spark/profiles/ilya/sales/s1/versions/2'].payload.statusChangedAt,5000);
});
test('new and restored sales receive server movement time while a plain edit of an old sale does not reset it',()=>{
 const before={...sale,status:'В работе'},profiles=convert({sales:[before]}).profiles,actor={uid:'u',profile:'boss'};
 const plainEdit=makeUpdates(profiles,{},[{profile:'ilya',kind:'sales',id:'s1',before,after:{...before,comm:'edited'}}],actor,'plain-op',6000);assert.equal(plainEdit['spark/profiles/ilya/sales/s1/versions/1'].payload.statusChangedAt,undefined);
 profiles.ilya.sales.s1.versions[0].deleted=true;
 const restored=makeUpdates(profiles,{},[{profile:'ilya',kind:'sales',id:'s1',before:null,after:before}],actor,'restore-op',7000);assert.equal(restored['spark/profiles/ilya/sales/s1/versions/1'].payload.statusChangedAt,7000);
 const added=makeUpdates({}, {},[{profile:'ilya',kind:'sales',id:'s2',before:null,after:{...sale,id:'s2',type:'АВ'}}],actor,'new-op',8000);assert.equal(added['spark/profiles/ilya/sales/s2/versions/1'].payload.statusChangedAt,8000);
});
test('boss and shared stale counts use last status change, ignore completed deals and honor the 14-day boundary',()=>{
 const c=protectedPage();c.run(`const statusNow=2000000000000;Date.now=()=>statusNow;db.sales=[
 {id:'changed',mgr:'filip',status:'Аванс получен',type:'Безнал',ts:statusNow-20*86400000,statusChangedAt:statusNow-86400000},
 {id:'old',mgr:'ilya',status:'В работе',type:'Безнал',ts:statusNow-20*86400000},
 {id:'edge',mgr:'ilya',status:'В работе',ts:statusNow-20*86400000,statusChangedAt:statusNow-14*86400000},
 {id:'closed',mgr:'ilya',status:'Закрыта',ts:statusNow-20*86400000},
 {id:'cancelled',mgr:'ilya',status:'Отменена',ts:statusNow-20*86400000}];`);
 assert.deepEqual(Array.from(c.run('db.sales.filter(s=>isStaleSale(s)).map(s=>s.id)')),['old']);assert.equal(c.run("teamFinanceMetric(db,'stale','2026-11',statusNow).total"),1);
 c.run('db.sales[1].statusChangedAt=statusNow;renderBossMetrics()');assert.ok(!c.el('boss-metrics').innerHTML.includes('Зависшие сделки'));assert.equal(c.run("teamFinanceMetric(db,'stale','2026-11',statusNow).total"),0);
 c.run('db.sales[2].statusChangedAt--');assert.equal(c.run('isStaleSale(db.sales[2])'),true);
});

test('bonus payments are owner-only, timestamped, retryable and reversible without changing accrual or margin',()=>{
 const original={...sale,bonus:50,company:'АС',investorShare:5};const profiles=convert({sales:[original]}).profiles;
 const change={profile:'ilya',kind:'sales',id:'s1',before:original,after:{...original,bonusPaidAmount:50}};
 const actor={uid:'owner',profile:'boss'},stamp={'.sv':'timestamp'};
 assert.throws(()=>makeUpdates(profiles,{},[change],{uid:'ilya',profile:'ilya'},'pay_1',stamp),/руководитель/);
 const paid=makeUpdates(profiles,{},[change],actor,'pay_1',stamp),v=paid['spark/profiles/ilya/sales/s1/versions/1'];
 assert.equal(v.payload.bonus,50);assert.equal(v.payload.margin,20);assert.deepEqual(v.payload.bonusPaidAt,stamp);assert.equal(paid['spark/teamView/sales/ilya/s1'].bonusPaidAmount,50);
 const state=structuredClone(profiles);state.ilya.sales.s1={head:1,versions:{...state.ilya.sales.s1.versions,1:{...v,at:123,payload:{...v.payload,bonusPaidAt:123}}}};
 assert.deepEqual(makeUpdates(state,{},[change],actor,'pay_1',456),{});
 const before=state.ilya.sales.s1.versions[1].payload;
 const note=makeUpdates(state,{},[{...change,before,after:{...before,comm:'note'}}],{uid:'ilya',profile:'ilya'},'note',456);
 assert.equal(note['spark/profiles/ilya/sales/s1/versions/2'].payload.bonusPaidAt,123);
 const undo=makeUpdates(state,{},[{...change,before,after:{...before,bonusPaidAmount:0}}],actor,'undo',456);
 assert.equal(undo['spark/profiles/ilya/sales/s1/versions/2'].payload.bonusPaidAmount,0);assert.equal(undo['spark/profiles/ilya/sales/s1/versions/2'].payload.bonusPaidAt,456);
 assert.throws(()=>makeUpdates(profiles,{},[{...change,after:{...original,bonusPaidAmount:51}}],actor,'overpay',123),/сумму/);
 assert.throws(()=>makeUpdates(profiles,{},[{...change,after:{...original,status:'В работе',bonusPaidAmount:50}}],actor,'open',123),/сумму/);
});
test('monthly bonus accrual stays visible while paid and unpaid sections reconcile and preserve payment history',()=>{
 const c=protectedPage();c.run(`currentMonth=()=> '2026-12';db.sales=[
 {id:'a',mgr:'ilya',status:'Закрыта',company:'АС',type:'Безнал',date:'2026-12-01',bonus:100,bonusPaidAmount:100,bonusPaidAt:123,margin:300},
 {id:'b',mgr:'ilya',status:'Закрыта',company:'АС',type:'Безнал',date:'2026-12-02',bonus:80,bonusPaidAmount:30,bonusPaidAt:124,margin:200},
 {id:'c',mgr:'ilya',status:'Закрыта',company:'АС',type:'АВ',date:'2026-12-03',bonus:20,margin:100},
 {id:'d',mgr:'ilya',status:'В работе',company:'АС',date:'2026-12-03',bonus:999}];renderBossMetrics();`);
 assert.equal(c.run("calcKpd('ilya','2026-12').bonus"),200);assert.equal(c.run("teamFinanceMetric(db,'bonus','2026-12').total"),200);assert.equal(c.run("managerMetricDetails(db,'ilya','bonus','2026-12').total"),200);
 assert.ok(c.el('boss-metrics').innerHTML.includes('<div class="m-v">₽200</div><div class="m-l">Бонусы всего</div>'));
 assert.ok(!c.el('boss-metrics').innerHTML.includes('К выплате до 15'));assert.ok(!c.el('boss-metrics').innerHTML.includes('К выплате с 15'));
 const detail=c.run("renderManagerMetricDetails(teamFinanceMetric(db,'bonus','2026-12'))");assert.ok(detail.includes('Начислено'));assert.ok(detail.includes('Выплачено'));assert.ok(detail.includes('Остаток'));assert.ok(detail.includes('aria-label="Не выплачено"'));assert.ok(detail.includes('aria-label="Выплачено"'));assert.ok(detail.includes('₽130'));assert.ok(detail.includes('₽70'));assert.ok(!detail.includes('onclick="setBonusPaid'));
 c.run("secureAuth={getIdentity:()=>({profile:'boss'})};currentUser='boss'");assert.ok(c.run("renderManagerMetricDetails(teamFinanceMetric(db,'bonus','2026-12'))").includes('onclick="setBonusPaid'));
 c.run("db.sales[1].bonus=10");assert.equal(c.run('bonusDue(db.sales[1])'),0);assert.ok(c.run('bonusPaymentControls(db.sales[1])').includes('больше начисленного'));
});
test('AS payment is investor-sale margin without deductions and uses the closing-date boundary',()=>{
 const c=protectedPage();c.run(`db.sales=[
 {mgr:'ilya',company:'АС',status:'Закрыта',type:'Безнал',date:'2026-11-30',shipDate:'2026-12-14',margin:1000,bonus:100,investorShare:400},
 {mgr:'ilya',company:'АС-Три-С',status:'Закрыта',type:'Безнал',date:'2026-12-01',shipDate:'2026-12-15',margin:2000,bonus:200,investorShare:600},
 {mgr:'ilya',company:'Три-С',status:'Закрыта',type:'Безнал',date:'2026-12-31',margin:100,bonus:20,investorShare:100},
 {mgr:'ilya',company:'КТ',status:'Закрыта',type:'Безнал',date:'2026-12-01',margin:999,investorShare:1},
 {mgr:'ilya',company:'АС',status:'Закрыта',type:'АВ',date:'2026-12-01',margin:999,investorShare:1},
 {mgr:'ilya',company:'АС',status:'В работе',type:'Безнал',date:'2026-12-01',margin:999,investorShare:1},
 {mgr:'ilya',company:'АС',status:'Закрыта',type:'Безнал',date:'2026-12-01',margin:999,investorShare:0}];`);
 assert.equal(c.run("teamFinanceMetric(db,'asShareFirst','2026-12').total"),1000);assert.equal(c.run("teamFinanceMetric(db,'asShareSecond','2026-12').total"),2100);
 assert.equal(c.run("teamFinanceMetric(db,'asShareSecond','2026-12').records.length"),2);
 c.run('db.sales[0].bonusPaidAmount=100');assert.equal(c.run("teamFinanceMetric(db,'asShareFirst','2026-12').total"),1000);
});

test('reported December example keeps AS payment 124525 and monthly bonuses 43950 after payout',()=>{
 const c=protectedPage();c.run(`currentMonth=()=> '2026-12';db.sales=[{id:'reported',mgr:'ilya',company:'Три-С',status:'Закрыта',type:'Безнал',date:'2026-12-01',margin:124525,bonus:43950,bonusPaidAmount:43950,investorShare:124525}];renderBossMetrics();showBonusDeals();`);
 assert.equal(c.run("teamFinanceMetric(db,'asShareFirst','2026-12').total"),124525);assert.equal(c.run("teamFinanceMetric(db,'marginAS','2026-12').total"),124525);assert.ok(!c.el('boss-metrics').innerHTML.includes('Маржа Три-С'));
 assert.equal(c.run("teamFinanceMetric(db,'bonus','2026-12').total"),43950);
 assert.ok(c.el('boss-metrics').innerHTML.replace(/\u00a0/g,' ').includes('₽43 950'));
 const details=c.el('open-deals-content').innerHTML;assert.ok(details.includes('Выплачено · 1'));assert.ok(details.includes('Не выплачено · 0'));
 c.run('db.sales[0].bonusPaidAmount=0;renderBossMetrics();showBonusDeals()');
 assert.equal(c.run("teamFinanceMetric(db,'bonus','2026-12').total"),43950);assert.ok(c.el('open-deals-content').innerHTML.includes('Не выплачено · 1'));
});

test('new deal calculator keeps AS/KT gross margin and splits investor net profit equally with one expense deduction',()=>{
 const c=protectedPage();
 for(const company of ['АС','КТ'])for(const rate of [15,20]){
  const f=c.run(`calculateDealFinance('${company}',4200000,3870000,30000,${rate})`);
  assert.equal(f.gross,300000);assert.equal(f.margin,300000);assert.equal(f.bonus,300000*rate/100);assert.equal(f.investorShare,0);
 }
 for(const company of ['Три-С','АС-Три-С']){
  const f=c.run(`calculateDealFinance('${company}',4200000,3870000,30000,20)`);
  assert.equal(f.rate,15);assert.equal(f.gross,300000);assert.equal(f.bonus,45000);assert.equal(f.margin,127500);assert.equal(f.investorShare,127500);assert.equal(f.margin+f.investorShare+f.bonus,f.gross);
 }
 const loss=c.run("calculateDealFinance('Три-С',100,200,20,15)");assert.equal(loss.bonus,0);assert.equal(loss.margin,-60);assert.equal(loss.investorShare,-60);
 const cents=c.run("calculateDealFinance('Три-С',100.01,0,0,15)");assert.equal(cents.margin,cents.investorShare);assert.ok(Math.abs(cents.margin*2+cents.bonus-cents.gross)<.00001);
});
test('every manager saves new automatic deals, edits their rate and leaves old financial records on legacy logic',async()=>{
 for(const id of ['ilya','filip','artg','arts','vlad','felix']){
  const c=protectedPage();c.run(`currentUser='${id}';saveDB=async change=>{change(db);return true};renderMySales=()=>{};renderMyMetrics=()=>{};`);
  for(const [field,value]of Object.entries({company:'АС-Три-С',sum:4200000,purchase:3870000,expense:30000,type:'Безнал',status:'Закрыта','ship-date':'2026-12-24','bonus-rate':20,date:'2026-12-01'}))c.el('s-'+field).value=value;
  await c.run('saveSale()');const created=c.run('JSON.parse(JSON.stringify(db.sales[0]))');assert.equal(created.mgr,id);assert.equal(created.bonusRate,15);assert.equal(created.margin,127500);assert.equal(created.investorShare,127500);assert.equal(created.bonus,45000);
  c.run('editRecord=clone(db.sales[0]);');c.el('e-reimbursed').checked=false;
  for(const [field,value]of Object.entries({company:'АС',sum:4200000,purchase:3870000,expense:30000,type:'Безнал',status:'Закрыта','ship-date':'2026-12-24','bonus-rate':20,date:'2026-12-01'}))c.el('e-'+field).value=value;
  await c.run('saveEditSale()');assert.equal(c.run('db.sales[0].bonusRate'),20);assert.equal(c.run('db.sales[0].margin'),300000);assert.equal(c.run('db.sales[0].bonus'),60000);assert.equal(c.run('db.sales[0].investorShare'),0);
  c.run(`delete db.sales[0].bonusRate;db.sales[0].margin=123;db.sales[0].bonus=456;db.sales[0].investorShare=789;editRecord=clone(db.sales[0]);`);
  c.el('e-margin').value=123;c.el('e-bonus').value=456;c.el('e-investor-share').value=789;
  await c.run('saveEditSale()');assert.equal(c.run('db.sales[0].margin'),123);assert.equal(c.run('db.sales[0].bonus'),456);assert.equal(c.run('db.sales[0].investorShare'),789);assert.equal(c.run('db.sales[0].bonusRate'),undefined);
 }
});

test('Tri-S 1% is taken from final sale before bonus and equal shares, and never duplicates manual expenses',()=>{
 const c=protectedPage();for(const company of ['Три-С','АС-Три-С']){const f=c.run(`calculateDealFinance('${company}',4400000,3700000,257600,15,true)`);assert.equal(f.tax,44000);assert.equal(f.expenseTotal,301600);assert.equal(f.gross,398400);assert.equal(f.bonus,59760);assert.equal(f.margin,169320);assert.equal(f.investorShare,169320);}
 for(const company of ['АС','КТ'])assert.equal(c.run(`calculateDealFinance('${company}',4400000,3700000,257600,15,true).tax`),0);assert.equal(c.run("triSTaxAmount('Три-С','АВ',4400000,true)"),0);
 for(const [field,value]of Object.entries({company:'Три-С',sum:4400000,purchase:3700000,expense:257600,type:'Безнал','bonus-rate':15}))c.el('s-'+field).value=value;
 c.el('s-tri-s-tax').checked=true;c.run('calcMarginAuto();calcMarginAuto()');assert.equal(Number(c.el('s-gross').value),398400);assert.equal(Number(c.el('s-expense').value),257600);
 c.el('s-tri-s-tax').checked=false;c.run('calcMarginAuto()');assert.equal(Number(c.el('s-gross').value),442400);
 c.el('s-tri-s-tax').checked=true;c.el('s-sum').value=4500000;c.run('calcMarginAuto()');assert.equal(Number(c.el('s-gross').value),497400);
});
test('tax choice survives create/edit round trips and toggling off restores original financial amounts',async()=>{
 const c=protectedPage();c.run("currentUser='ilya';saveDB=async change=>{change(db);return true};renderMySales=()=>{};renderMyMetrics=()=>{};");
 for(const [field,value]of Object.entries({company:'Три-С',sum:4400000,purchase:3700000,expense:257600,type:'Безнал',status:'Закрыта','ship-date':'2026-12-29','bonus-rate':15,date:'2026-12-01'}))c.el('s-'+field).value=value;
 c.el('s-tri-s-tax').checked=true;await c.run('saveSale()');assert.equal(c.run('db.sales[0].triSTaxEnabled'),true);assert.equal(c.run('db.sales[0].expense'),257600);assert.equal(c.run('db.sales[0].margin'),169320);assert.equal(c.el('s-tri-s-tax').checked,false);
 c.run('openEditModal(saleHandle(db.sales[0]))');assert.equal(c.el('e-tri-s-tax').checked,true);assert.equal(Number(c.el('e-gross').value),398400);
 c.el('e-tri-s-tax').checked=false;await c.run('saveEditSale()');assert.equal(c.run('db.sales[0].triSTaxEnabled'),false);assert.equal(c.run('db.sales[0].expense'),257600);assert.equal(c.run('db.sales[0].margin'),188020);
});

test('refresh preserves a pending new-deal draft, respects cancellation and never interrupts a save',()=>{
 const c=protectedPage(),store=new Map();let reloads=0;
 c.context.window.location={reload:()=>reloads++};c.context.sessionStorage={getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)};c.run("currentUser='ilya'");
 c.listeners.input({target:{id:'s-client',closest:selector=>selector==='#t-sales, #t-day'?{}:null}});assert.equal(c.run('window.bmDrafts.hasUnsavedChanges()'),true);
 c.context.confirm=()=>false;c.run('refreshDashboard()');assert.equal(reloads,0);assert.equal(JSON.parse(store.get('bm-draft-v2:ilya')).dirtyForms[0],'s-');
 c.context.confirm=()=>true;c.run('saving=true;refreshDashboard()');assert.equal(reloads,0);c.run('saving=false;refreshDashboard()');assert.equal(reloads,1);
 let prevented=false;c.windowListeners.beforeunload({preventDefault:()=>prevented=true});assert.equal(prevented,false);assert.equal(JSON.parse(store.get('bm-draft-v2:ilya')).dirtyForms[0],'s-');
 c.run("window.bmDrafts.clearSaved('s-')");assert.equal(c.run('window.bmDrafts.hasUnsavedChanges()'),false);
});

test('new investor sales default to levy for every manager and preserve manual and saved choices',()=>{
 for(const id of ['ilya','filip','artg','arts','vlad','felix']){
  const c=protectedPage();c.run(`currentUser='${id}'`);
  c.el('s-type').value='\u0411\u0435\u0437\u043d\u0430\u043b';c.el('s-sum').value=4400000;c.el('s-purchase').value=3700000;c.el('s-expense').value=257600;
  for(const company of ['\u0422\u0440\u0438-\u0421','\u0410\u0421-\u0422\u0440\u0438-\u0421']){
   c.el('s-company').value=company;c.el('s-tri-s-tax').checked=false;c.run('calcMarginAuto(true)');assert.equal(c.el('s-tri-s-tax').checked,true);assert.equal(Number(c.el('s-gross').value),398400);
   c.el('s-tri-s-tax').checked=false;c.run('calcMarginAuto()');assert.equal(c.el('s-tri-s-tax').checked,false);assert.equal(Number(c.el('s-gross').value),442400);
  }
  for(const company of ['\u0410\u0421','\u041a\u0422']){c.el('s-company').value=company;c.run('calcMarginAuto(true)');assert.equal(c.el('s-tri-s-tax').checked,false);}
  c.el('s-company').value='\u0422\u0440\u0438-\u0421';c.run('calcMarginAuto(true)');c.el('s-type').value='\u0410\u0412';c.run('toggleAVFields()');assert.equal(c.el('s-tri-s-tax').checked,false);
  c.el('s-type').value='\u0411\u0435\u0437\u043d\u0430\u043b';c.run('toggleAVFields()');assert.equal(c.el('s-tri-s-tax').checked,true);
  c.run('editRecord={bonusRate:15}');c.el('e-company').value='\u0422\u0440\u0438-\u0421';c.el('e-type').value='\u0411\u0435\u0437\u043d\u0430\u043b';c.el('e-tri-s-tax').checked=false;c.run('calcMarginAutoEdit()');assert.equal(c.el('e-tri-s-tax').checked,false);
 }
 const html=fs.readFileSync(new URL('./index.html',import.meta.url),'utf8');assert.ok(html.includes('id="s-company" onchange="calcMarginAuto(true)"'));assert.ok(html.includes('id="e-company" onchange="calcMarginAutoEdit()"'));
});

test('all six managers save AV net of expenses without hidden bonus, purchase or personal debt',async()=>{
 for(const id of ['ilya','filip','artg','arts','vlad','felix']){
  const c=protectedPage();c.run(`currentUser='${id}';saveDB=async change=>{change(db);return true};renderMySales=()=>{};renderMyMetrics=()=>{};`);
  for(const [field,value]of Object.entries({company:'АС-Три-С',sum:144000.55,purchase:90000,expense:35000.15,reimburse:3000,'investor-share':1000,bonus:6000,type:'АВ',status:'Закрыта','ship-date':'2026-12-29',date:'2026-12-22'}))c.el('s-'+field).value=value;
  c.el('s-tri-s-tax').checked=true;await c.run('saveSale()');
  const saved=c.run('JSON.parse(JSON.stringify(db.sales[0]))');
  assert.equal(saved.margin,109000.40);assert.equal(saved.expense,35000.15);assert.equal(saved.sum,144000.55);
  for(const field of ['purchase','bonus','investorShare','reimburse'])assert.equal(saved[field],0,field);
  assert.equal(saved.bonusRate,undefined);assert.equal(saved.triSTaxEnabled,undefined);
  assert.equal(c.run('avNetAmount(100.01,200.02)'),-100.01);
 }
});
test('editing legacy AV recalculates net and preserves payment history, dates and reimbursement entries',async()=>{
 const c=protectedPage();c.run(`currentUser='ilya';db.sales=[{id:'legacy-av',mgr:'ilya',company:'АС',type:'АВ',status:'Закрыта',date:'2026-12-22',shipDate:'2026-12-28',sum:144000,expense:0,margin:144000,bonus:1000,bonusPaidAmount:1000,bonusPaidAt:123,reimburse:3000,reimbursed:true,investorShare:0,bonusComm:'Historical',ts:1}];saveDB=async change=>{change(db);return true};openEditModal(saleHandle(db.sales[0]));`);
 assert.equal(c.el('e-expense-wrap').style.display,'');assert.equal(c.el('e-sum-label').textContent,'Сумма АВ, ₽');
 for(const field of ['purchase','reimburse','reimbursed','bonus','bonus-comm','rate','gross','investor-share','margin'])assert.equal(c.el('e-'+field+'-wrap').style.display,'none',field);
 c.el('e-expense').value=35000;c.run('calcMarginAutoEdit()');assert.equal(Number(c.el('e-av-net').value),109000);
 await c.run('saveEditSale()');const saved=c.run('db.sales[0]');assert.equal(saved.margin,109000);assert.equal(saved.bonusRate,undefined);assert.equal(saved.bonus,1000);assert.equal(saved.bonusPaidAmount,1000);assert.equal(saved.bonusPaidAt,123);assert.equal(saved.reimburse,3000);assert.equal(saved.reimbursed,true);assert.equal(saved.shipDate,'2026-12-28');
});
test('AV type switches retain typed purchase/expenses and restore ordinary and investor finance controls',()=>{
 const c=protectedPage(),moves=[];c.el('s-type-wrap').after=el=>moves.push(['type',el]);c.el('s-purchase-wrap').after=el=>moves.push(['purchase',el]);
 for(const [field,value]of Object.entries({company:'АС-Три-С',type:'Безнал',sum:4400000,purchase:3700000,expense:257600,'bonus-rate':15}))c.el('s-'+field).value=value;
 c.run('calcMarginAuto(true)');c.el('s-type').value='АВ';c.run('toggleAVFields()');
 assert.equal(moves.at(-1)[0],'type');assert.equal(moves.at(-1)[1],c.el('s-date-wrap'));assert.equal(Number(c.el('s-av-net').value),4142400);assert.equal(c.el('s-tri-s-tax').checked,false);
 c.el('s-type').value='Безнал';c.run('toggleAVFields()');assert.equal(moves.at(-1)[0],'purchase');assert.equal(c.el('s-sum-label').textContent,'Цена продажи, ₽');assert.equal(c.el('s-av-net-wrap').style.display,'none');assert.equal(c.el('s-reimburse-wrap').style.display,'');assert.equal(Number(c.el('s-purchase').value),3700000);assert.equal(Number(c.el('s-expense').value),257600);assert.equal(Number(c.el('s-margin').value),169320);assert.equal(c.el('s-tri-s-tax').checked,true);
});
test('saved AV net reaches personal, owner, shared metrics and their drill-downs exactly once',()=>{
 const c=protectedPage();c.run(`currentMonth=()=> '2026-12';db.sales=[{id:'net-av',mgr:'ilya',company:'АС',type:'АВ',status:'Закрыта',date:'2026-12-22',shipDate:'2026-12-28',sum:144000,expense:35000,margin:109000,bonus:0}];`);
 assert.equal(c.run("calcKpd('ilya','2026-12').marginAV"),109000);assert.equal(c.run("calcKpd('ilya','2026-12').margin"),0);assert.equal(c.run("calcKpd('ilya','2026-12').rev"),0);
 const original=c.run('JSON.parse(JSON.stringify(db.sales[0]))'),projection=projectTeamSale(original);
 c.context.shared={sales:[projection],activity:[],plans:{}};
 assert.equal(c.run("teamFinanceMetric(shared,'av','2026-12').total"),109000);assert.equal(c.run("managerMetricDetails(db,'ilya','av','2026-12').total"),109000);
 c.run('renderBossMetrics();showAVDeals()');assert.ok(c.el('boss-metrics').innerHTML.includes('109'));assert.ok(c.el('open-deals-content').innerHTML.includes('109'));
});

test('investor card shows the enabled monthly 1% separately without changing shares or financial records',()=>{
 const c=protectedPage();c.run(`currentMonth=()=> '2026-12';db.sales=[
 ...[4380000,2060000,4200000,4400000,13600000].map((sum,i)=>({id:'tax'+i,mgr:'ilya',company:i%2?'АС-Три-С':'Три-С',type:'Безнал',status:'Закрыта',date:'2026-11-01',shipDate:'2026-12-22',sum,triSTaxEnabled:true,margin:100,investorShare:100,bonus:10})),
 {mgr:'ilya',company:'Три-С',type:'Безнал',status:'Закрыта',date:'2026-12-10',sum:123456.78,triSTaxEnabled:true,investorShare:0,margin:0},
 ...[
 {company:'Три-С',triSTaxEnabled:false},{company:'Три-С'},
 {company:'АС',triSTaxEnabled:true},{company:'КТ',triSTaxEnabled:true},
 {company:'Три-С',type:'АВ',triSTaxEnabled:true},
 {company:'Три-С',status:'В работе',triSTaxEnabled:true},
 {company:'Три-С',shipDate:'2026-11-30',triSTaxEnabled:true}
 ].map((extra,i)=>({id:'excluded'+i,mgr:'ilya',company:'Три-С',type:'Безнал',status:'Закрыта',date:'2026-12-01',shipDate:'2026-12-22',sum:999999,margin:2,investorShare:2,...extra}))
 ];beforeTaxCard=JSON.stringify(db);renderBossMetrics();`);
 const html=c.el('boss-metrics').innerHTML,summary=html.match(/id="investor-tax-summary"[^>]*>([\s\S]*?)<\/button>/)[1];
 assert.ok(summary.includes('287\u00a0634,57'),summary);assert.ok(summary.startsWith('Отдельно 1% Три-С:'));
 assert.equal(c.run('JSON.stringify(db)'),c.run('beforeTaxCard'));
 const investor=c.run('db.sales.filter(s=>s.status===\'Закрыта\' && (s.shipDate||s.date).startsWith(\'2026-12\') && s.investorShare>0).reduce((n,s)=>n+s.investorShare,0)');
 assert.ok(html.includes('₽'+Number(investor).toLocaleString('ru-RU')+'</div><div class="m-l">Доля инвестора'));
 c.run("currentMonth=()=> '2026-11';renderBossMetrics()");assert.ok(c.el('boss-metrics').innerHTML.match(/id="investor-tax-summary"[^>]*>([\s\S]*?)<\/button>/)[1].includes('9\u00a0999,99'));
});

test('1% drill-down reconciles each eligible deal to its card total, closing period and kopecks',()=>{
 const c=protectedPage();c.run(`currentMonth=()=> '2026-12';db.sales=[
 ...[4380000,2060000,4200000,4400000,13600000].map((sum,i)=>({id:'levy'+i,mgr:'ilya',company:i%2?'АС-Три-С':'Три-С',type:'Безнал',status:'Закрыта',date:'2026-11-01',shipDate:'2026-12-22',sum,triSTaxEnabled:true,investorShare:100})),
 {id:'zero-profit',mgr:'filip',company:'Три-С',type:'Безнал',status:'Закрыта',date:'2026-12-01',sum:123456.78,triSTaxEnabled:true,investorShare:0},
 ...[{triSTaxEnabled:false},{triSTaxEnabled:undefined},{company:'АС'},{type:'АВ'},{status:'В работе'},{shipDate:'2026-11-30'}].map((extra,i)=>({id:'skip'+i,mgr:'ilya',company:'Три-С',type:'Безнал',status:'Закрыта',date:'2026-12-01',shipDate:'2026-12-22',sum:999999,triSTaxEnabled:true,...extra}))
 ];beforeLevyDetails=JSON.stringify(db);renderBossMetrics();`);
 const details=c.run("investorTaxDetails('2026-12')");assert.equal(details.records.length,6);assert.deepEqual(Array.from(details.records.map(r=>r.tax)),[43800,20600,42000,44000,136000,1234.57]);assert.equal(details.total,287634.57);
 assert.equal(c.run("investorTaxDetails('2026-11').total"),9999.99);assert.equal(c.run("investorTaxDetails('2027-01').records.length"),0);assert.equal(c.run("investorTaxDetails('all').total"),297634.56);
 assert.ok(c.el('boss-metrics').innerHTML.includes('287\u00a0634,57'));assert.equal(c.run('JSON.stringify(db)'),c.run('beforeLevyDetails'));
});
test('1% button stops the investor-card click and opens an escaped read-only breakdown for owner',()=>{
 const c=protectedPage();c.context.api={getIdentity:()=>({profile:'boss'})};let stopped=0;c.context.event={stopPropagation(){stopped++;}};
 c.run(`secureAuth=api;currentUser='boss';currentMonth=()=> '2026-12';db.sales=[{id:'one',mgr:'filip',company:'АС-Три-С',type:'Безнал',status:'Закрыта',date:'2026-12-12',sum:4200000,triSTaxEnabled:true,investorShare:100,client:'<img src=x onerror=alert(1)>',tech:'Truck <script>'}];beforeReadOnlyLevy=JSON.stringify(db);renderBossMetrics();`);
 const button=c.el('boss-metrics').innerHTML.match(/<button[^>]*id="investor-tax-summary"[\s\S]*?<\/button>/)[0],onclick=button.match(/onclick="([^"]+)"/)[1];c.run(onclick);
 assert.equal(stopped,1);assert.equal(c.run('openDealsView'),'investor-tax');const html=c.el('open-deals-content').innerHTML;
 for(const value of ['Цена продажи','Нагрузка 1%','4\u00a0200\u00a0000','42\u00a0000','АС-Три-С','Филипп','12.12'])assert.ok(html.includes(value),value);
 assert.ok(html.includes('&lt;img'));assert.ok(!html.includes('<img'));assert.ok(!html.includes('<script>'));assert.equal(c.run('JSON.stringify(db)'),c.run('beforeReadOnlyLevy'));
 c.run("currentMonth=()=> '2027-01';showInvestorTaxDeals()");assert.ok(c.el('open-deals-content').innerHTML.includes('Итого 1%: ₽0'));assert.ok(c.el('open-deals-content').innerHTML.includes('Сделок с включённой нагрузкой 1% за этот период нет.'));
});
test('1% breakdown requires the authenticated owner even when invoked directly',()=>{
 for(const profile of [null,'ilya']){const c=protectedPage();c.context.api={getIdentity:()=>profile?{profile}:null};c.run("secureAuth=api;currentUser='boss';investorTaxDetails=()=>{throw Error('Must not read financial details');};showInvestorTaxDeals()");assert.ok(c.el('protection-message').textContent.includes('руководителю'));assert.ok(!c.el('open-deals-content').innerHTML);}
});
