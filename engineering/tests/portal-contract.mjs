import assert from "node:assert/strict";
import vm from "node:vm";

/** Return the actual lazy-loader list for Engineering, in execution order. */
export function engineeringScripts(read) {
  const source=read("loader.js");
  const sandbox={window:{},document:{}};
  vm.runInNewContext(source,sandbox,{filename:"loader.js"});
  const group=sandbox.window.LizhiLoader.groupFor("engineering");
  assert.equal(group,"engineering","The Engineering route must remain lazy-loaded");
  const src=source.match(/const GROUPS\s*=\s*(\{[\s\S]*?\});\s*const ROUTE_GROUP\b/)?.[1];
  assert.ok(src,"The loader must declare the route asset manifest");
  const entries=JSON.parse(src)[group];
  assert.ok(Array.isArray(entries) && entries.length>0,"Missing Engineering asset list");
  return entries.join("\n");
}

export function assertFinanceStorageIsolation(read) {
  const finance=read("finance/storage/finance-db.js");
  const engineering=read("engineering/storage/engineering-db.js");
  assert.match(finance,/\bDB_NAME\s*=\s*["']lizhi-finance["']/);
  assert.match(engineering,/\bDB_NAME\s*=\s*["']lizhi-engineering["']/);
  assert.doesNotMatch(engineering,/lizhi-finance|FinanceStorage/);
  // Verify Finance's actual migration boundary, rather than pinning an
  // independent product's schema version to an old Engineering milestone.
  const version=Number(finance.match(/\bDB_VERSION\s*=\s*(\d+)\b/)?.[1]);
  const migration=finance.match(/function migrateFinanceDb[\s\S]*?(?=function openFinanceDb)/)?.[0]??"";
  const versions=[...migration.matchAll(/event\.oldVersion\s*<\s*(\d+)/g)].map(match=>Number(match[1]));
  assert.ok(versions.includes(1),"Finance must retain its initial migration");
  assert.equal(version,Math.max(...versions),"Finance's database version must match its migration boundary");
}

/** Verify the install handler actually precaches the Engineering loader's exact URLs. */
export async function assertActiveEngineeringPrecache(read,...assetPaths) {
  const scope="https://example.test/portal/";
  const handlers=new Map();
  const opened=[];
  const precached=new Set();
  vm.runInNewContext(read("sw.js"),{
    URL,
    self:{
      registration:{scope},
      addEventListener(type,handler){handlers.set(type,handler);},
      skipWaiting(){}
    },
    caches:{async open(name){
      opened.push(name);
      return {async addAll(urls){for(const url of urls) precached.add(url);}};
    }}
  },{filename:"sw.js"});
  assert.ok(handlers.has("install"),"Missing service worker install handler");
  let pending;
  handlers.get("install")({waitUntil(promise){pending=promise;}});
  assert.ok(pending,"Service worker installation must await precaching");
  await pending;
  assert.equal(opened.length,1,"Install should open one active precache");
  assert.match(opened[0],/^lizhi-cloud-v\d+$/);
  const loaderAssets=engineeringScripts(read).split("\n");
  for(const path of assetPaths) {
    const assets=loaderAssets.filter(asset=>new URL(asset,scope).pathname===new URL(path,scope).pathname);
    assert.equal(assets.length,1,`Expected one Engineering loader entry for ${path}`);
    assert.match(assets[0],/\?v=\d+$/);
    assert.ok(precached.has(new URL(assets[0],scope).href),`Active cache missing ${assets[0]}`);
  }
}
