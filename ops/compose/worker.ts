declare const PAGE:string;
declare const SCRIPT:string;

// Static files only. No database, mail provider, analytics or draft storage.
export default {
  fetch(request:Request) {
    const {pathname,search}=new URL(request.url);
    const page=pathname==='/';
    if(search || (!page && pathname!=='/compose.js')) return new Response(null,{status:404});
    if(!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
    return new Response(request.method==='HEAD'?null:page?PAGE:SCRIPT,{headers:{
      'Content-Type':(page?'text/html':'application/javascript')+'; charset=utf-8',
      'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'X-Robots-Tag':'noindex, nofollow',
    }});
  },
};
