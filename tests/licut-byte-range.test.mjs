import assert from 'node:assert/strict';
import test from 'node:test';
import {getByteRange} from '../scripts/byte-range.mjs';
test("large immutable media: exact RFC 9110 single seek range",()=>{
 const n=432*1024**2;
 assert.deepEqual(getByteRange(undefined,n),{status:200,start:0,end:n-1});
 assert.deepEqual(getByteRange("bytes=0-65535",n),{status:206,start:0,end:65535});
 assert.deepEqual(getByteRange("bytes=452984800-",n),{status:206,start:452984800,end:n-1});
 assert.deepEqual(getByteRange("bytes=-32",n),{status:206,start:452984800,end:n-1});
 assert.deepEqual(getByteRange("bytes=0-452984999",n),{status:206,start:0,end:n-1});
 for(const x of ["bytes=452984832-","bytes=8-4","bytes=-0","bytes=-","bytes=0-8,11-15","items=0-12","bytes=999999999999999999999-"])
  assert.deepEqual(getByteRange(x,n),{status:416},x);
});
