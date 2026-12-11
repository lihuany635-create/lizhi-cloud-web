export function cloudDisabledResponse(){
 return Response.json({error:'cloud_disabled',message:'此工作台已改為本機模式，雲端功能已停用。'},{status:410,headers:{'Cache-Control':'no-store'}});
}
