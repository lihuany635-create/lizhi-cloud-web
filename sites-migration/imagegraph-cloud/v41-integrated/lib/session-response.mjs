// Identity is supplied by Sites dispatch, not inferred from a browser flag.
// Return only display fields; never return credentials or request headers.
export function sessionResponse(user){
 return Response.json({authenticated:!!user,user:user?{displayName:user.displayName,email:user.email}:null},{headers:{'Cache-Control':'private, no-store, max-age=0','Vary':'Cookie','X-Content-Type-Options':'nosniff'}});
}
