const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const source=html.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/\ninit\(\);\s*$/,'');
function dashboard(sales=[]){
 const elements=new Map();const el=id=>{if(!elements.has(id))elements.set(id,{value:'',innerHTML:'',textContent:'',style:{},classList:{add(){},remove(){},contains(){return true;}},querySelector(){return {textContent:''};},querySelectorAll(){return [];},focus(){}});return elements.get(id);};
 const exports=[];
 const context=vm.createContext({document:{getElementById:el,querySelectorAll:()=>[],addEventListener(){}},window:{addEventListener(){}},console,setInterval(){},setTimeout(){},XLSX:{utils:{json_to_sheet:rows=>{exports.push(rows);return {};},book_new:()=>({}),book_append_sheet(){}},writeFile(){}},alert:message=>{throw Error(message);}});
 vm.runInContext(source,context);vm.runInContext(`db={sales:${JSON.stringify(sales)},activity:[],plans:{}};today=()=> '2026-11-30';`,context);el('month-filter').value='2026-11';
 return {el,exports,run:code=>vm.runInContext(code,context)};
}
function fixtures(mgr='ilya'){
 const base={mgr,date:'2026-11-01',shipDate:'2026-11-24',type:'Безнал',status:'Закрыта',client:'Synthetic client',tech:'Synthetic truck'};
 const rows=['КТ','АС','Три-С','АС-Три-С'].map((company,i)=>({...base,id:mgr+'_'+i,company,sum:(i+1)*100,margin:(i+1)*10,bonus:i+1,investorShare:(i+1)*5}));
 return [...rows,{...base,id:mgr+'_av',company:'АС-Три-С',type:'АВ',sum:50,margin:50,bonus:5},{...base,id:mgr+'_old',company:'КТ',shipDate:'2026-10-24',sum:900,margin:90},{...base,id:mgr+'_open',company:'АС-Три-С',status:'В работе',sum:1000,margin:100},{...base,id:mgr+'_cancel',company:'АС-Три-С',status:'Отменена',sum:1000,margin:100}];
}
const managers=['ilya','filip','artg','arts','vlad','felix'];
test('all six managers exclude direct Tri-S from turnover while preserving margin, bonuses, sales counts and source values',()=>{
 const sales=managers.flatMap(fixtures),c=dashboard(sales);
 for(const id of managers){
  const k=c.run(`calcKpd('${id}','2026-11')`);
  assert.equal(k.rev,700);assert.equal(k.margin,100);assert.equal(k.cnt,4);assert.equal(k.bonus,15);assert.equal(k.marginAV,50);
  const detail=c.run(`managerMetricDetails(db,'${id}','revenue','2026-11')`);
  assert.equal(detail.total,k.rev);assert.equal(detail.records.length,3);assert.ok(!detail.records.some(s=>s.company==='Три-С'));
  assert.equal(c.run(`managerMetricDetails(db,'${id}','sales','2026-11').total`),4);
 }
 assert.equal(c.run('JSON.stringify(db.sales)'),JSON.stringify(sales));
});
test('boss, shared overview, filtered totals and export agree on owned turnover',()=>{
 const c=dashboard(fixtures());c.run('renderBossMetrics();renderAllSales();exportSalesToExcel();');
 assert.ok(c.el('boss-metrics').innerHTML.includes('<div class="m-v">₽700</div><div class="m-l">Оборот</div>'));
 assert.ok(c.el('all-sales-total').innerHTML.includes('Оборот: ₽700'));
 assert.ok(c.el('all-sales-body').innerHTML.includes('badge bi">Три-С</span>'));
 assert.equal(c.run("teamFinanceMetric(db,'revenue','2026-11').total"),700);
 assert.equal(c.run("teamFinanceMetric(db,'sales','2026-11').total"),4);
 assert.equal(c.run("teamFinanceMetric(db,'margin','2026-11').total"),100);
 assert.throws(()=>c.run("teamFinanceMetric(db,'marginTriS','2026-11')"),/Неизвестный показатель/);
 assert.equal(c.run("teamFinanceMetric(db,'marginAS','2026-11').total"),90);
 assert.equal(c.run("teamFinanceMetric(db,'bonus','2026-11').total"),15);
 assert.equal(c.run("teamFinanceMetric(db,'investor','2026-11').total"),50);
 assert.equal(c.exports[0].reduce((n,s)=>n+s['В оборот'],0),700);
 assert.equal(c.exports[0].find(s=>s['Компания']==='Три-С')['Сумма'],300);
 c.el('filter-company').value='Три-С';c.run('renderAllSales()');assert.ok(c.el('all-sales-total').innerHTML.includes('Оборот: ₽0'));
 c.el('filter-company').value='АС-Три-С';c.run('renderAllSales()');assert.ok(c.el('all-sales-total').innerHTML.includes('Оборот: ₽400'));
});
test('changing only a company recalculates turnover in both directions without changing other figures',()=>{
 const c=dashboard(fixtures());c.run("db.sales[2].company='АС-Три-С'");
 assert.equal(c.run("calcKpd('ilya','2026-11').rev"),1000);
 assert.equal(c.run("teamFinanceMetric(db,'revenue','2026-11').total"),1000);
 c.run("db.sales[2].company='Три-С';db.sales[3].company='Три-С'");
 assert.equal(c.run("calcKpd('ilya','2026-11').rev"),300);
 assert.equal(c.run("calcKpd('ilya','2026-11').margin"),100);
 assert.equal(c.run("calcKpd('ilya','2026-11').bonus"),15);
 assert.equal(c.run("teamFinanceMetric(db,'revenue','2026-11').total"),300);
});
test('historical periods, shipment dates and legacy companies retain their existing accounting',()=>{
 const c=dashboard(fixtures());assert.equal(c.run("calcKpd('ilya','all').rev"),1600);assert.equal(c.run("calcKpd('ilya','2026-10').rev"),900);
 c.run("db.sales[3].date='2026-10-01';db.sales[0].company='БМ';delete db.sales[1].company;");
 assert.equal(c.run("calcKpd('ilya','2026-11').rev"),700);
 assert.equal(c.run("teamFinanceMetric(db,'revenue','2026-11').total"),700);
 assert.equal(c.run("saleCompany({company:'БМ'})"),'КТ');assert.equal(c.run('saleTurnover({company:"Три-С",sum:999})'),0);
 assert.ok(!c.run('companyBadge({company:"<script>"})').includes('<script>'));
});
test('both forms, all company filters and deal details show both new company names',()=>{
 const c=dashboard(fixtures());
 for(const id of ['s-company','e-company','filter-company','client-search-company']){
  const options=html.match(new RegExp('<select id="'+id+'"[^>]*>([\\s\\S]*?)</select>'))[1];
  assert.ok(options.includes('<option>Три-С</option>'));assert.ok(options.includes('<option>АС-Три-С</option>'));
 }
 const detail=c.run("renderManagerMetricDetails(managerMetricDetails(db,'ilya','sales','2026-11'))");
 assert.ok(detail.includes('<th>Компания</th>'));assert.ok(detail.includes('Три-С'));assert.ok(detail.includes('АС-Три-С'));
});

// Regression: AS and AS–Tri-S are one margin group; company identity and turnover remain distinct.
test('combined AS margin reconciles across owner card, shared overview and deal drill-downs',()=>{
 const sales=fixtures(),c=dashboard(sales);
 c.run('renderBossMetrics();renderAllSales();showMarginDeals("АС");');
 const metrics=c.el('boss-metrics').innerHTML;
 assert.ok(metrics.includes('<div class="m-v">₽90</div><div class="m-l">Маржа АС</div>'));
 assert.ok(!metrics.includes('Маржа АС-Три-С'));assert.ok(!metrics.includes('Маржа Три-С'));assert.ok(c.el('open-deals-content').innerHTML.includes('badge bi">Три-С</span>'));
 assert.ok(c.el('open-deals-content').innerHTML.includes('Всего: 3 сделок, маржа ₽90'));
 assert.ok(c.el('open-deals-content').innerHTML.includes('badge ba">АС</span>'));
 assert.ok(c.el('open-deals-content').innerHTML.includes('badge bai">АС-Три-С</span>'));
 const metric=c.run('teamFinanceMetric(db,"marginAS","2026-11")');
 assert.equal(metric.total,90);assert.equal(metric.records.length,3);
 assert.equal(c.run('teamFinanceMetric(db,"marginKT","2026-11").total')+metric.total,100);
 assert.ok(!fs.readFileSync(path.join(__dirname,'../protection/web/team-finance.js'),'utf8').includes('marginASTriS'));
 assert.equal(c.run('JSON.stringify(db.sales)'),JSON.stringify(sales));
 assert.equal(c.run('calcKpd("ilya","2026-11").rev'),700);
 assert.equal(c.run('calcKpd("ilya","2026-11").bonus'),15);
 c.el('filter-company').value='АС-Три-С';c.run('renderAllSales()');
 assert.ok(c.el('all-sales-body').innerHTML.includes('badge bai">АС-Три-С</span>'));
 assert.ok(c.el('all-sales-total').innerHTML.includes('badge ba">АС</span>'));
 assert.ok(!c.el('all-sales-total').innerHTML.includes('badge bai">АС-Три-С</span>'));
});
