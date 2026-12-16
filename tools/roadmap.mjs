import {readFileSync,writeFileSync,renameSync,unlinkSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const root=fileURLToPath(new URL('../docs/roadmap/',import.meta.url));
const file=join(root,'STATE.json');
const read=name=>readFileSync(join(root,name),'utf8');
if(!existsSync(join(root,'PLAN.md'))){
  console.log('План удалён; дорожная карта отключена.');
  process.exit(0);
}
const [op='next',id,...rest]=process.argv.slice(2);
const reason=rest.join(' ').trim();
const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
const changes=['start','note','block','unblock','done','reopen'];
let locked=false;
try{
  if(changes.includes(op)){
    writeFileSync(file+'.lock',String(process.pid),{flag:'wx'});
    locked=true;
  }
  const state=JSON.parse(read('STATE.json'));
  const tasks=new Map(), ends=new Map();
  let prereq=[],previous='',phase='';
  for(const line of read('PLAN.md').split('\n')){
    const h=line.match(/^## (\d\d) · /);
    if(h){phase=h[1];previous='';prereq=[];continue}
    if(line.startsWith('Зависит от ')){
      const refs=line.slice(11).match(/\d\d/g)??[];
      prereq=refs.map(x=>{assert(ends.has(x),'Нет предшественника '+x);return ends.get(x)});
    }
    const card=line.match(/^### (\d\d\.\d\d) · (.+)$/);
    if(!card)continue;
    const [,key,title]=card;
    assert(key.startsWith(phase+'.')&&!tasks.has(key),'Повтор или ошибка ID '+key);
    tasks.set(key,{title,deps:previous?[previous]:prereq});
    previous=key;ends.set(phase,key);
  }
  assert(tasks.size>0&&state.schema===1,'Нет плана или неверная версия');
  for(const k of Object.keys(state.tasks))assert(tasks.has(k),'Неизвестный ID '+k);
  const keys=[...tasks.keys()];
  const status=k=>state.tasks[k]?.status??'todo';
  const ready=k=>tasks.get(k).deps.every(d=>status(d)==='done');
  const current=()=>keys.find(k=>status(k)==='active');
  function validate(){
    assert(keys.filter(k=>status(k)==='active').length<=1,'Более одной активной карточки');
    for(const k of keys){
      const s=status(k);
      assert(['active','todo','done','blocked'].includes(s),'Ошибка статуса '+k);
      if(['done','active'].includes(s))assert(ready(k),'Не закрыты зависимости '+k);
      if(['done','blocked'].includes(s))assert(state.tasks[k]?.note?.trim(),'Отсутствует отчёт '+k);
    }
  }
  validate();
  if(changes.includes(op)){
    assert(tasks.has(id),'Нужен существующий ID');
    const before=status(id);
    if(op!=='start')assert(reason.length>=8,'Приложите результат или причину (минимум 8 символов)');
    function set(k,status,note){state.tasks[k]={status,note,at:new Date().toISOString()}}
    if(op==='start'){
      assert(!current()&&before==='todo'&&ready(id),'Карточка занята, заблокирована или зависит от незавершённых работ');
      set(id,'active',reason||state.tasks[id]?.note||'');
    }else if(op==='unblock'){
      assert(before==='blocked','Нет блокировки');set(id,'todo',reason);
    }else if(op==='reopen'){
      assert(before==='done','Карточка не завершена');
      set(id,'todo',reason);
      for(const k of keys)if(!ready(k)&&['done','active'].includes(status(k)))set(k,'todo','Перепроверить после '+id);
    }else{
      assert(before==='active','Сначала начните задачу');
      if(op==='done')assert(read('HANDOFF.md').split('## Шаблон следующей записи').at(-1).includes(id),'Добавьте в конец HANDOFF.md запись с ID');
      set(id,({note:'active',block:'blocked',done:'done'})[op],reason);
    }
    validate();
    const tmp=file+'.'+process.pid+'.tmp';
    writeFileSync(tmp,JSON.stringify(state,null,2)+'\n',{flag:'wx'});
    renameSync(tmp,file);
  }else assert(['next','check','list'].includes(op),'Команды: check next list start note block unblock done reopen');
  const done=keys.filter(k=>status(k)==='done').length;
  console.log('Принято '+done+' / '+tasks.size+' · фаз '+ends.size);
  for(const k of keys)if(op==='list'||status(k)==='blocked')console.log(k,status(k),tasks.get(k).title,state.tasks[k]?.note??'');
  const next=current()||keys.find(k=>status(k)==='todo'&&ready(k));
  if(next)console.log('Далее',next,tasks.get(next).title,state.tasks[next]?.note??'');
  else console.log(done===tasks.size?'План завершён':'Нет доступных задач. Проверьте блокировки.');
}catch(e){console.error(e.message);process.exitCode=1}
finally{if(locked)unlinkSync(file+'.lock')}
