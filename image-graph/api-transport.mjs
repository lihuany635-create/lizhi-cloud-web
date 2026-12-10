import {integrationConfig} from './runtime-config.mjs?v=36';
import {createBridgeClient} from './bridge-client.mjs?v=36';
let bridge;
export const integrated=()=>!!integrationConfig.backendOrigin;
export function privateBridge(){return bridge??=createBridgeClient({backendOrigin:integrationConfig.backendOrigin})}
export const apiFetch=(path,options)=>integrated()?privateBridge().fetch(path,options):fetch(path,options);
