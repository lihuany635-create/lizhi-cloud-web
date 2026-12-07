import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const require=createRequire(import.meta.url);
const domain=require("../finance/domain/finance-domain.js");
const holdings=require("../finance/holdings/holdings-domain.js");
const ui=require("../finance/holdings/holdings-ui.js");
const store=require("../finance/holdings/holdings-store.js");
const cash=[{id:"broker-cash",initialBalance:5000},{id:"wallet",initialBalance:1000},{id:"portfolio-already-including-stocks",initialBalance:25000,includeInAssets:false}];
const stock={id:"test",code:"0050",shares:10,avgCost:90};
const priced=holdings.summarize([stock],{"0050":{price:100}});
const unknown={id:"unknown",code:"9999",shares:10,avgCost:77};
const cards=[{id:"card"}], ledger=[{type:"credit_card_purchase",amount:300,creditCardId:"card",date:"2026-12-07"}];

test("add market value once, preserve brokerage cash and subtract card debt once",()=>{
  assert.deepEqual(domain.calculateAssetOverview(cash,cards,ledger,priced),{
    accountAssets:6000,holdingAssets:1000,liabilities:300,assets:7000,netWorth:6700,status:"complete"
  });
  assert.notEqual(priced.netValue,priced.marketValue);
});
test("partial, unavailable, no quote, no holdings and other currency are distinct",()=>{
  const compute=(v,currency)=>domain.calculateAssetOverview(cash,cards,ledger,v,currency);
  assert.equal(compute(holdings.summarize([stock,unknown],{"0050":{price:100}})).status,"partial");
  assert.equal(compute(holdings.summarize([unknown])).status,"unpriced");
  assert.equal(compute(holdings.summarize([unknown])).holdingAssets,null);
  assert.equal(compute(holdings.summarize([])).status,"empty");
  assert.equal(compute(null).status,"unavailable");
  assert.equal(compute(priced,"USD").status,"currency");
  assert.equal(compute(priced,"USD").assets,6000);
});
test("overview cards show market value and label partial quotes; monthly reports stay unchanged",()=>{
  const js=readFileSync(new URL("../finance/pages/home.js",import.meta.url),"utf8");
  const stats=js.slice(js.indexOf("  function stats("),js.indexOf("\n  }",js.indexOf("  function stats("))+4);
  const ctx={ui:{transactions:ledger,accounts:cash,cards},FinanceDomain:domain,holdings:{
    assetValuation:()=>holdings.summarize([stock,unknown],{"0050":{price:100}}),
    state:()=>({cloud:{state:"ok"}})
  },month:()=>"2026-12",setting:(_key,defaultValue)=>defaultValue,money:String,esc:String};
  const html=vm.runInNewContext(stats+";stats(true)",ctx);
  assert.match(html,/總資產[\s\S]*?<strong>7000<\/strong>/);
  assert.match(html,/持股市值[\s\S]*?部分估值：1／2 檔有報價/);
  assert.match(html,/淨資產[\s\S]*?<strong>6700<\/strong>/);
  assert.doesNotMatch(vm.runInNewContext(stats+";stats()",ctx),/總資產|持股市值/);
});
test("controller hides the prior owner's position immediately on identity change",async()=>{
  let owner="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
  const local=store.create({backend:store.memoryBackend(),owner:async()=>owner});
  await local.save(stock);
  await local.setMeta("lastQuotes",{quotes:{"0050":{price:100}},fetchedAt:new Date().toISOString()});
  const controller=ui.create({store:local,quotes:{fetchQuotes:async()=>({quotes:{"0050":{price:100}},missing:[],failed:[]})}});
  await controller.load();
  assert.equal(controller.assetValuation().marketValue,1000);
  owner="bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
  const changed=controller.authChanged();
  assert.equal(controller.assetValuation(),null);
  await changed;
  await controller.load();
  assert.equal(controller.assetValuation().count,0);
});
