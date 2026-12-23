import { aiSlots, createHeadlessMatch, runTicks } from '../tests/simulation/headlessMatch';
const races=(process.argv[2]??'dominion,dominion').split(',');
const {game}=await createHeadlessMatch({map:process.env.MAP??'tidefall',slots:races.map((r,i)=>({...aiSlots(8,(process.argv[4]??'hard') as any)[i],faction:r.replace('idle','dominion'),type:r==='idle'?'human':'ai'})),victoryConditions:false,startingResources:process.argv[5]?{minerals:4000,plasma:3000}:undefined} as any);
const min=+(process.argv[3]??12);
import { EnhancedAISystem } from '../src/engine/systems/EnhancedAISystem';
const ai=game.world.getSystem(EnhancedAISystem) as any;const lost:any={};game.eventBus.on('unit:died',(e:any)=>{lost[e.playerId]=(lost[e.playerId]??0)+1});
for(let m=1;m<=min;m++){runTicks(game,1200);
 const c:any={};for(const e of game.world.getEntitiesWith('Building','Transform') as any){const b=e.get('Building'),t=e.get('Transform');if(b.requiresWaterAdjacent)console.log('   dock',b.state,b.buildProgress.toFixed(2),t.x,t.y,'rally',b.rallyX,b.rallyY,'queue',b.productionQueue.map((q:any)=>q.id).join())}for(const k of ['Building','Unit'])for(const e of game.world.getEntitiesWith(k,'Selectable') as any){const o=e.get('Selectable').playerId,b=e.get(k);const id=b.buildingId??b.unitId;((c[o]??={})[id]??=0);c[o][id]++}
 console.log(m,Object.entries(c).filter(([o])=>/player/.test(o)).map(([o,v]:any)=>{const a=ai.getAIPlayer?.(o);return o+` $${Math.round(a?.minerals??-1)}/${Math.round(a?.plasma??-1)} army${a?.armySupply} sup${a?.supply}/${a?.maxSupply} lost${lost[o]??0} `+Object.entries(v).map(([a,b])=>a+b).join(' ')}).join('\n   '))}
