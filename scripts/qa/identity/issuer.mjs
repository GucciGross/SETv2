// Fictional issuer pair. No Internet access, real credentials or mail needed.
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, randomUUID, sign} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:https';
assert.equal(process.env.SET_DISPOSABLE_TEST,'1');
const site='http://127.0.0.1:'+Number(process.env.SET_TEST_PORT);
const browser='https://127.0.0.1:'+Number(process.env.SET_ISSUER_PORT);
const accounts={
  member:{email:'reader@example.test',name:'Taylor',sub:'reader'},
  owner:{email:'owner@example.test',name:'Jordan',sub:'director'},
  different:{email:'reader@example.test',name:'Different person',sub:'other'},
  renamed:{email:'new-contact@example.test',name:'Taylor',sub:'reader'}
};
const encode=data=>Buffer.from(JSON.stringify(data)).toString('base64url');
const codes=new Map(), info=new Map();
const keys={first:generateKeyPairSync('rsa',{modulusLength:2048}),second:generateKeyPairSync('rsa',{modulusLength:2048})};
createServer({key:readFileSync('/private/key.pem'),cert:readFileSync('/trust/issuer.pem')},async (req,res)=>{
  try {
    const url=new URL(req.url,browser), [,provider,action]=url.pathname.split('/');
    assert.ok(['first','second'].includes(provider));
    const issuer='https://issuer:8443/'+provider;
    const redirect=site+'/api/auth/oidc/callback'+(provider==='first'?'':'/secondary');
    const send=value=>{res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(value));};
    const {publicKey,privateKey}=keys[provider];
    if (action==='.well-known') return send({issuer,authorization_endpoint:browser+'/'+provider+'/authorize',
      jwks_uri:issuer+'/keys',token_endpoint:issuer+'/token',userinfo_endpoint:issuer+'/user',
      token_endpoint_auth_methods_supported:['client_secret_post']});
    if (action==='keys') return send({keys:[{...publicKey.export({format:'jwk'}),kid:provider,alg:'RS256',use:'sig'}]});
    if (action==='authorize') {
      const params=url.searchParams;
      assert.equal(params.get('redirect_uri'),redirect);
      assert.equal(params.get('client_id'),provider);
      assert.equal(params.get('code_challenge_method'),'S256');
      assert.ok(params.get('nonce') && params.get('state'));
      const choice=params.get('account');
      if (!choice) {
        res.writeHead(200,{'content-type':'text/html','cache-control':'no-store','referrer-policy':'no-referrer'});
        return res.end(Object.keys(accounts).map(k=>'<p><a href="?'+params.toString()+'&amp;account='+k+'">'+k+'</a></p>').join(''));
      }
      assert.ok(Object.hasOwn(accounts,choice));
      const batch=params.get('batch');
      assert.ok(/^[a-f0-9]{10}$/.test(batch));
      const code=randomUUID();
      const person=accounts[choice];
      const account={...person,email:person.email.replace('@','+'+batch+'@'),sub:person.sub+batch};
      codes.set(code,{provider,params,account});
      res.writeHead(302,{location:redirect+'?'+new URLSearchParams({code,state:params.get('state'),iss:issuer})});
      return res.end();
    }
    if (action==='token') {
      let body='';
      for await (const chunk of req) body+=chunk;
      const form=new URLSearchParams(body);
      const record=codes.get(form.get('code'));
      codes.delete(form.get('code'));
      assert.equal(form.get('client_id'),provider);
      assert.ok(form.get('client_secret')===process.env[provider.toUpperCase()+'_SECRET']);
      assert.equal(form.get('redirect_uri'),redirect);
      assert.equal(record.provider,provider);
      assert.equal(createHash('sha256').update(form.get('code_verifier')).digest('base64url'),record.params.get('code_challenge'));
      const iat=Math.floor(Date.now()/1000), access_token=randomUUID();
      const claims={iss:issuer,aud:provider,sub:record.account.sub,nonce:record.params.get('nonce'),iat,exp:iat+120};
      const message=encode({alg:'RS256',kid:provider})+'.'+encode(claims);
      const id_token=message+'.'+sign('sha256',Buffer.from(message),privateKey).toString('base64url');
      info.set(access_token,{...record.account,email_verified:true});
      return send({id_token,access_token,token_type:'Bearer'});
    }
    if (action==='user') {
      const token=req.headers.authorization?.slice(7), user=info.get(token);
      info.delete(token);
      assert.ok(user);
      return send(user);
    }
    res.writeHead(404);res.end();
  } catch {res.writeHead(400);res.end();}
}).listen(8443,'0.0.0.0');
