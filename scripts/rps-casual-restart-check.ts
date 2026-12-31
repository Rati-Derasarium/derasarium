import './require-disposable-test-database.ts'
import { mock } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { RPS_GAME_ID,type RpsStatePayload, type RpsSign } from '@derasarium/shared'
import {pool} from '../packages/server/src/db/client'
import {ensureSignupGrant,getBalances} from '../packages/server/src/wallet/ledger'
import {
  clearCheckpointedMatches, createMatch, createMatchForQueue, handleMatchReady, getMatchDebugStateForTests, getLiveMatchForParticipant, handleReconnect,
  recoverOrphanMatches,configureTerminalResolutionRetryForTests
} from '../packages/server/src/matchmaking/matches'
import type {MatchmakingSocket} from '../packages/server/src/matchmaking/socketAuth'
import {rpsPvpRuntime as runtime} from '../packages/server/src/matchmaking/rpsPvp'
import {saveCasualCheckpoint} from '../packages/server/src/matchmaking/casualCheckpoints'

function check(name:string, ok:unknown) {assert.ok(ok,name);console.log('PASS '+name)}
async function until(predicate:()=>boolean|Promise<boolean>){
 for(let i=0;i<400;i++){if(await predicate())return;await delay(25)}
 throw Error('Timed out waiting for checkpoint or result')
}
const user=()=> 'rps_'+randomUUID().slice(0,13)
function player(userId:string,guest=false){
 const states:RpsStatePayload[]=[]
 const socket={id:randomUUID(),connected:true,data:{userId,username:userId,isGuest:guest},
 handshake:{auth:{resumeControllerId:randomUUID()}},
 emit:(event:string,state:RpsStatePayload)=>{if(event==='rps:state')states.push(state);return true}} as unknown as MatchmakingSocket
 return {userId,username:userId,currency:'COINS' as const,stake:guest?0:25,socket,view:()=>states.at(-1)}
}
async function main(){
 await recoverOrphanMatches()
 const a=player(user()),b=player(user())
 for(const p of [a,b]){
   await pool.query('INSERT INTO users(id,username,password_hash) VALUES($1,$1::text,$2)',[p.userId,randomUUID()])
   await ensureSignupGrant(p.userId)
 }
 const balances=async()=>Promise.all([a,b].map(async p=>(await getBalances(p.userId)).coins))
 const id=await createMatch(RPS_GAME_ID,a,b,101,undefined,'Friend',{allowRematch:false})
 assert.ok(id)
 const saved=async()=>(await pool.query('SELECT data FROM rps_checkpoints WHERE match_id=$1',[id])).rows[0]?.data
 const owner=(await pool.query('SELECT token FROM rps_checkpoint_owner')).rows[0].token
 check('Admission checkpoints with both stakes held',(await saved()).round===1&&String(await balances())==='975,975')
 const play=(p:ReturnType<typeof player>,sign:RpsSign,round:number)=>runtime.handleSubmit(p.socket,{matchId:id,sign,round})
 play(a,'paper',1);play(b,'rock',1)
 await until(()=>a.view()?.round===2)
 play(a,'scissors',2)
 await until(()=>!!b.view()?.opponentLocked)
 const row=await saved()
 check('Acknowledged lock, score and last throw durable',row.p1.sign==='scissors'&&row.p1.score===1&&row.lastRound.p1.opponentSign==='rock')
 runtime.close();clearCheckpointedMatches()
 await recoverOrphanMatches()
 check('Restart does not refund or capture twice',String(await balances())==='975,975')
 await assert.rejects(saveCasualCheckpoint(owner,{...row,revision:row.revision+1}),/RPS_OWNER_FENCED/)
 check('Old owner cannot advance after takeover',(await saved()).revision===row.revision)
 const a2=player(a.userId),b2=player(b.userId),other=player(user())
 check('An unrelated identity cannot restore a seat',!handleReconnect(other.userId,other.socket)&&!getLiveMatchForParticipant(id,other.userId))
 check('First seat resumes with controls held',handleReconnect(b.userId,b2.socket)&&!!b2.view()?.resumeBy&&b2.view()?.opponentLocked&&b2.view()?.yourSign===null&&!JSON.stringify(b2.view()).includes('scissors'))
 check('No play while waiting',!play(b2,'paper',2))
 await delay(100)
 check('Owner sees exactly the saved sign after both return',handleReconnect(a.userId,a2.socket)&&a2.view()?.yourSign==='scissors'&&!b2.view()?.resumeBy)
 const v=a2.view()!
 check('Same clock budget, round and score',v.round===2&&v.yourScore===1&&v.deadlineAt-v.serverTime===row.remainingMs)
 check('Replacing a lock or acting from an old transport fails',!play(a2,'rock',2)&&!play(a,'paper',2))
 play(b2,'paper',2)
 await until(()=>a2.view()?.round===3)
 check('Restored throw scores exactly once',a2.view()?.yourScore===2)
 let interrupted=false
 configureTerminalResolutionRetryForTests({failureInjector:async()=>{interrupted=true;throw Error('simulated settlement gap')},retryDelayMs:10000})
 play(a2,'rock',3);play(b2,'scissors',3)
 await until(()=>interrupted)
 check('Final decision durable before payout',(await saved()).completion.scoreP1===3&&String(await balances())==='975,975')
 runtime.close();clearCheckpointedMatches()
 configureTerminalResolutionRetryForTests({failureInjector:null,retryDelayMs:null})
 await recoverOrphanMatches()
 await until(async()=>!(await saved()))
 check('Terminal checkpoint replays one payout and removes secrets',String(await balances())==='1025,975')
 await recoverOrphanMatches()
 const history=(await pool.query('SELECT * FROM matches_history WHERE id=$1',[id])).rows[0]
 check('A second recovery preserves original score, seed and balances',history.winner_id===a.userId&&history.score_p1===3&&Number(history.seed)===101&&String(await balances())==='1025,975')

 // The first queue client acknowledged. The other never saw the match.
 const qa=player(a.userId),qb=player(b.userId)
 qa.socket.data.readyAck=qb.socket.data.readyAck=true
 const before=await balances()
 const ratings=async()=>JSON.stringify((await pool.query('SELECT * FROM player_game_ratings WHERE user_id IN ($1,$2) ORDER BY user_id,game_id',[a.userId,b.userId])).rows)
 const previousRatings=await ratings()
 const queued=await createMatchForQueue(RPS_GAME_ID,qa,qb,102)
 const queueId=queued.matchId
 assert.ok(queueId)
 const queuedData=async()=>(await pool.query('SELECT data FROM rps_checkpoints WHERE match_id=$1',[queueId])).rows[0]?.data
 check('Queue requires both acknowledgements and holds both stakes',String((await queuedData()).queueReady)==='false,false'&&String(await balances())==='1000,950')
 handleMatchReady(qa.socket,{matchId:queueId})
 await until(async()=>String((await queuedData())?.queueReady)==='true,false')
 runtime.close();clearCheckpointedMatches()
 mock.timers.enable({apis:['setTimeout']})
 try{
   await recoverOrphanMatches()
   const restored=getMatchDebugStateForTests(queueId)
   check('Only the acknowledged queued seat survives recovery as ready',restored.presenceGated&&restored.joinedCount===1)
   const returned=player(a.userId)
   check('Lone returning player waits for the missing acknowledgement',handleReconnect(a.userId,returned.socket)&&!!returned.view()?.resumeBy)
   mock.timers.tick(60_001)
 }finally{mock.timers.reset()}
 await until(async()=>!(await queuedData()))
 const cancelled=(await pool.query('SELECT status,winner_id,status_reason FROM matches_history WHERE id=$1',[queueId])).rows[0]
 check('A recovered no-show awards no win and refunds both stakes',cancelled.status==='ABORTED'&&!cancelled.winner_id&&cancelled.status_reason.includes('failed to join')&&String(await balances())===String(before))
 check('A recovered no-show has no rating effects',(await ratings())===previousRatings&&(await pool.query('SELECT 1 FROM player_rating_events WHERE match_id=$1',[queueId])).rowCount===0)
}
main().catch(e=>{console.error('FAIL RPS restart',e);process.exitCode=1}).finally(async()=>{
 runtime.close();clearCheckpointedMatches();await pool.end()
})
