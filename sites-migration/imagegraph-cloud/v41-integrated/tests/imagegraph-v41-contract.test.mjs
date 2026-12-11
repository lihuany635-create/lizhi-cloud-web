import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {handleImagegraphMCP} from '../lib/imagegraph-mcp.mjs';
test('all 37 published v40 tool schemas and native file parameters remain identical',async()=>{const baseline=JSON.parse(readFileSync(new URL('./fixtures/imagegraph-v40-tools.json',import.meta.url),'utf8')),response=await(await handleImagegraphMCP(new Request('https://isolated.test/mcp',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})}),{},{})).json(),tools=response.result.tools;assert.equal(baseline.length,37);assert.equal(tools.length,53);for(const old of baseline)assert.deepEqual(tools.find(t=>t.name===old.name),old);});
