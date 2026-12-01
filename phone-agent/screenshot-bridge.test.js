/* Run: node phone-agent/screenshot-bridge.test.js (development branch only). */
'use strict';
const assert=require('node:assert/strict');
const bridge=require('./screenshot-bridge.js');
const jpeg=Buffer.from([0xff,0xd8,0xff,0xd9]).toString('base64');
(async()=>{
 assert.deepEqual([...bridge.validateJpegBase64(jpeg)],[255,216,255,217]);
 assert.throws(()=>bridge.validateJpegBase64('abcd'),/INVALID_JPEG_SIGNATURE/);
 assert.throws(()=>bridge.validateJpegBase64('!'),/INVALID_JPEG_BASE64/);
 assert.equal(bridge.timestampName('tab-a9p',new Date('2026-12-01T08:02:03Z'),true),'tab-a9p_20261201_160203_標註.jpg');
 const file=await bridge.captureToJpeg({device:'tab-a9p',capture:async()=>({mimeType:'image/jpeg',data:jpeg}),now:new Date('2026-12-01T08:02:03Z')});
 assert.equal(file.name,'tab-a9p_20261201_160203.jpg');
 await assert.rejects(bridge.captureToJpeg({device:'a22',capture:async()=>({mimeType:'image/png',data:jpeg})}),/UNSUPPORTED_SCREENSHOT_FORMAT/);
 const folderId='test-folder';
 const verified=await bridge.uploadVerified({file,folderId,upload:async()=>({id:'test-file'}),verify:async()=>({id:'test-file',name:file.name,mimeType:'image/jpeg',parents:[folderId]})});
 assert.equal(verified.verified,true);
 await assert.rejects(bridge.uploadVerified({file,folderId,upload:async()=>({id:'test-file'}),verify:async()=>({id:'test-file',name:file.name,mimeType:'image/jpeg',parents:['wrong-folder']})}),/DRIVE_READBACK_MISMATCH/);
 console.log('PASS screenshot bridge: 7 checks; mock adapters only, no live device or Drive access');
})().catch(e=>{console.error(e);process.exitCode=1;});
