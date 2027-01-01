// Shared request budget, cooldowns and recognising YouTube's limit pages.
const test=require('node:test'),assert=require('node:assert/strict'),N=require('../extension/network');
const NOW=1.8e12,MIN=60000;
const spend=(state,times,options)=>{let granted=0;for(const t of times){const r=N.permit(state,t,options);state=r.state;granted+=r.ok;}return {state,granted};};
test('the budget holds in every period and recovers as time passes',()=>{
  const burst=spend({},Array(50).fill(NOW));assert.equal(burst.granted,10);const r=N.permit(burst.state,NOW+1000);assert.deepEqual([r.ok,r.reason,r.wait],[false,'budget',59000]);assert(N.permit(burst.state,NOW+MIN).ok);
  const steady=spend({},Array.from({length:3600},(_,i)=>NOW+i*1000));for(const [period,max] of N.BUDGET){const times=steady.state.requests;for(const t of times)assert(times.filter(x=>x>=t&&x<t+period).length<=max);}assert(steady.granted<=90);
});
test('background work gets half, and leaves the rest for the user',()=>{const b=spend({},Array(20).fill(NOW),{background:true});assert.equal(b.granted,5);assert(N.permit(b.state,NOW).ok);});
test('cooldowns grow, count one incident once, and start small again after a quiet period',()=>{
  let s={},now=NOW;for(const wait of N.COOLDOWNS){s=N.onLimit(s,now);assert.equal(s.until-now,wait);assert.deepEqual(N.onLimit(s,now+1000).strikes,s.strikes);assert.equal(N.onLimit(s,now+1000).until,s.until);assert.equal(N.permit(s,now+1000).reason,'cooldown');now=s.until;}
  s=N.onLimit(s,now);assert.equal(s.until-now,N.COOLDOWNS.at(-1));assert.equal(N.onLimit(s,now+N.FORGIVE).strikes,1);
});
test('after a cooldown one request is tried first, and background work waits',()=>{
  const s=N.onLimit({},NOW),t=s.until;assert.equal(N.permit(s,t,{background:true}).ok,false);const first=N.permit(s,t);assert(first.ok&&first.probe);assert.equal(N.permit(first.state,t+10).reason,'probe');
  const good=N.onSuccess(first.state,t+900);assert(N.permit(good,t+901).ok&&N.permit(good,t+901,{background:true}).ok);assert.equal(good.strikes,1,'the next limit still waits longer');assert.equal(N.onLimit(good,t+1000).until-t-1000,N.COOLDOWNS[1]);
  assert(N.permit(first.state,t+N.PROBE_MS).ok,'an unanswered trial does not block for ever');
});
test('Retry-After: seconds, dates, nonsense and extremes',()=>{
  assert.equal(N.retryAfterMs('120',NOW),120000);assert.equal(N.retryAfterMs(new Date(NOW+90000).toUTCString(),NOW),90000);for(const x of [null,undefined,'','soon','-5',new Date(NOW-1000).toUTCString()])assert.equal(N.retryAfterMs(x,NOW),0);assert.equal(N.retryAfterMs('99999999',NOW),N.LONGEST);
  assert.equal(N.onLimit({},NOW,30*MIN).until,NOW+30*MIN);assert.equal(N.onLimit({},NOW,1000).until,NOW+N.COOLDOWNS[0]);const s=N.onLimit({},NOW);assert.equal(N.onLimit(s,NOW+1000,60*MIN).until,NOW+1000+60*MIN);
});
test('challenge pages are recognised with any status; ordinary pages are not',()=>{
  for(const html of ['<form id="captcha-form" action="index"></form>','Our systems have detected unusual traffic from your computer network','<a href="https://www.google.com/sorry/index?q=x">','your computer may be sending automated queries'])assert(N.isChallenge(html),html);
  assert(!N.isChallenge('<script>var ytInitialData = {"title":"Why Google shows unusual traffic captcha-form"};</script>'));assert(!N.isChallenge('<html>Service page</html>'));assert(!N.isChallenge(''));assert(!N.isChallenge(null));
  assert.deepEqual([200,404,403,429,503].map(N.isLimitStatus),[false,false,true,true,true]);
});
test('saved state is cleaned: a changed clock or damaged record cannot block for ever',()=>{
  assert.equal(N.clean({until:NOW+1e12},NOW).until,NOW+N.LONGEST);assert.deepEqual(N.clean(null,NOW),{requests:[],until:0,strikes:0,at:0,probing:false,probe:0});const s=N.clean({requests:['x',NOW+5,NOW-1,NOW-3600001],strikes:99,at:NOW+5,probing:'yes'},NOW);assert.deepEqual(s.requests,[NOW-1]);assert.equal(s.strikes,0);assert.equal(s.probing,false);
});
test('countdown text',()=>{assert.deepEqual([0,1,75000,3600000].map(N.countdown),['0:00','0:01','1:15','1:00:00']);});
