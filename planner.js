/* FinançasPro BR — planejamento, calendário e obrigações.
 * As previsões não criam lançamentos: liquidar uma obrigação é uma ação explícita.
 */
(function (root) {
  'use strict';
  const cents = x => Math.round((Number(x) || 0) * 100);
  const value = x => x / 100;
  const ymIndex = ym => Number(ym.slice(0,4)) * 12 + Number(ym.slice(5,7)) - 1;
  function monthAt(ym, offset) {
    const i = ymIndex(ym) + offset;
    return String(Math.floor(i/12)).padStart(4,'0') + '-' + String(i % 12 + 1).padStart(2,'0');
  }
  function dueAt(ym, day) {
    const [y,m] = ym.split('-').map(Number);
    return ym + '-' + String(Math.min(Math.max(1,Number(day)||1),new Date(y,m,0).getDate())).padStart(2,'0');
  }
  const empty = () => ({ recurring: [], debts: [], extraExpense: 0 });
  function normalize(raw) {
    const p = raw && typeof raw === 'object' ? raw : {};
    return {recurring:Array.isArray(p.recurring)?p.recurring:[], debts:Array.isArray(p.debts)?p.debts:[], extraExpense:Math.max(0,Number(p.extraExpense)||0)};
  }
  function entries(planner, ym, transactions) {
    const tx = new Map(transactions.map(t=>[t.plannerKey,t]).filter(([k])=>k));
    const events = [];
    for(const r of planner.recurring) {
      if(!r.start || ym < r.start.slice(0,7) || (r.end && ym > r.end.slice(0,7))) continue;
      const date = dueAt(ym,r.day);
      if(date < r.start || (r.end && date > r.end)) continue;
      const key = 'rec:' + r.id + ':' + ym;
      events.push({key,source:'recurring',sourceId:r.id,label:r.name,date,amount:cents(r.amount),bankId:r.bankId,category:r.category,tx:tx.get(key)});
    }
    for(const d of planner.debts) {
      if(!d.start) continue;
      const n=ymIndex(ym)-ymIndex(d.start.slice(0,7))+1;
      if(n<1 || n>Number(d.count)) continue;
      const key='debt:'+d.id+':'+n;
      events.push({key,source:'debts',sourceId:d.id,label:d.name+' • '+n+'/'+d.count,date:dueAt(ym,d.start.slice(-2)),amount:cents(d.amount),bankId:d.bankId,category:'Outros',prior:n<=Number(d.priorPaid||0),tx:tx.get(key)});
    }
    return events.map(e=>({...e,paid:!!(e.tx||e.prior)})).sort((a,b)=>a.date.localeCompare(b.date)||a.label.localeCompare(b.label));
  }
  function createFinancialPlanner(deps) {
    const {state,formatBRL,formatDateBR,escapeHTML,calculateSalarySchedule,getInvoiceMetricsForBank,getTodayISO,computeBankBalances,persistCurrentVault,renderAll,showToast,showConfirm}=deps;
    const el=id=>document.getElementById(id), fmt=x=>formatBRL(value(x)), esc=escapeHTML;
    const amount=x=>cents(x);
    const panel='bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm';
    const field='w-full rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-indigo-500';
    const button='px-4 py-2.5 rounded-xl font-bold text-xs bg-indigo-600 hover:bg-indigo-700 text-white';
    const subtle='px-3 py-2 rounded-xl font-bold text-xs bg-indigo-50 dark:bg-slate-800 text-indigo-700 dark:text-indigo-300';
    const lbl=(name,html)=>'<label class="block space-y-1"><span class="block text-xs font-bold text-slate-600 dark:text-slate-400">'+name+'</span>'+html+'</label>';
    const input=(name,type,attrs='')=>'<input name="'+name+'" type="'+type+'" class="'+field+'" '+attrs+'>';
    const bankSelect=()=>'<select name="bankId" class="'+field+'" required>'+state.profile.banks.map(b=>'<option value="'+esc(b.id)+'">'+esc(b.name)+'</option>').join('')+'</select>';
    const categories=['Moradia','Transporte','Alimentação','Saúde','Educação','Assinaturas','Lazer','Compras','Outros'];
    const getPlan=()=>state.planner;
    const list=(ym)=>entries(getPlan(),ym,state.transactions);
    const monthLabel=ym=>new Date(Number(ym.slice(0,4)),Number(ym.slice(5,7))-1,1).toLocaleDateString('pt-BR',{month:'long',year:'numeric'});
    function planned(ym) {
      const out=list(ym).map(e=>({...e,type:'out'}));
      calculateSalarySchedule(ym).filter(s=>s.amount>0).forEach(s=>out.push({label:s.name,date:s.customDate,amount:amount(s.amount),type:'in',source:'salary',paid:s.alreadyPosted}));
      state.upcomingPayments.filter(p=>(p.dueDate||'').slice(0,7)===ym).forEach(p=>out.push({label:p.description,date:p.dueDate,amount:amount(p.amount),type:'out',source:'upcoming',paid:p.status==='paid'}));
      state.profile.banks.forEach(b=>{
        const inv=getInvoiceMetricsForBank(b.id,ym);
        if(inv.totalSpent>0)out.push({label:'Fatura '+b.name,date:dueAt(ym,b.dueDay||10),amount:amount(inv.remaining),type:'out',source:'invoice',paid:inv.remaining<=0});
      });
      return out.sort((a,b)=>a.date.localeCompare(b.date));
    }
    function outstandingBefore(ym) {
      const starts=[...getPlan().recurring,...getPlan().debts].map(x=>(x.start||ym).slice(0,7)).filter(x=>x<=ym);
      const first=starts.sort()[0]||ym;
      const span=Math.min(1200,Math.max(0,ymIndex(ym)-ymIndex(first)));
      let results=[];
      for(let i=span;i>0;i--)results.push(...list(monthAt(ym,-i)).filter(e=>!e.paid).map(e=>({...e,type:'out'})));
      results.push(...state.upcomingPayments.filter(p=>p.status!=='paid'&&(p.dueDate||'').slice(0,7)<ym).map(p=>({label:p.description,date:p.dueDate,amount:amount(p.amount),type:'out',source:'upcoming'})));
      return results;
    }
    function projection(ym, extra=getPlan().extraExpense) {
      const today=getTodayISO(), current=today.slice(0,7), historic=ym<current;
      const anchor=historic?ym:current, start=historic?dueAt(monthAt(ym,-1),31):today;
      const base=Object.values(computeBankBalances(start)).reduce((s,b)=>s+amount(b),0);
      let saldo=base, months=[];
      const n=Math.max(0,Math.min(120,ymIndex(ym)-ymIndex(anchor)));
      for(let i=0;i<=n;i++) {
        const period=monthAt(anchor,i);
        let events=planned(period).filter(e=>!e.paid);
        // Pendências anteriores são assumidas como pagamento no primeiro mês da projeção.
        if(i===0 && !historic)events=events.concat(outstandingBefore(period));
        // Lançamentos futuros já registrados: incluir apenas movimentos que afetam caixa.
        for(const t of state.transactions) {
          if(!t.date || t.date<=start || t.date.slice(0,7)!==period || t.type==='transferencia'||t.method==='Crédito')continue;
          events.push({label:t.description,date:t.date,amount:amount(t.amount),type:t.type==='entrada'?'in':'out',source:'recorded'});
        }
        const ins=events.filter(e=>e.type==='in').reduce((s,e)=>s+e.amount,0);
        const outs=events.filter(e=>e.type==='out').reduce((s,e)=>s+e.amount,0);
        const extraC=amount(extra);
        months.push({ym:period,opening:saldo,income:ins,outgo:outs,extra:extraC,ending:saldo+ins-outs-extraC,events});
        saldo=months.at(-1).ending;
      }
      return {base,anchor,months,selected:months.at(-1),historic,beyond:ymIndex(ym)-ymIndex(anchor)>120};
    }
    function cards(items) {
      return '<div class="grid grid-cols-2 xl:grid-cols-'+items.length+' gap-3">'+items.map(([title,num,note,color])=>'<div class="'+panel+'"><p class="text-xs font-semibold text-slate-500">'+title+'</p><p class="text-lg sm:text-2xl mt-2 font-extrabold '+(color||'')+'">'+fmt(num)+'</p><p class="text-[11px] mt-1 text-slate-500">'+note+'</p></div>').join('')+'</div>';
    }
    function projectionHtml(id,compact=false) {
      const target=el(id); if(!target)return;
      const p=projection(state.selectedMonth), m=p.selected;
      if(p.historic||p.beyond){target.innerHTML='<div class="'+panel+'"><h3 class="font-bold">Projeção financeira</h3><p class="text-sm text-slate-500 mt-2">Selecione o mês atual ou um mês futuro (até 10 anos) para simular.</p></div>';return;}
      const color=m.ending<0?'text-rose-600':'text-emerald-600';
      const headline=compact?'<div class="flex justify-between items-center gap-3"><div><h3 class="font-extrabold text-sm">Planejamento do mês</h3><p class="text-xs text-slate-500">Previsão de caixa • '+monthLabel(m.ym)+'</p></div><button class="'+subtle+'" onclick="App.switchTab(\'forecast\')">Ver projeção</button></div>':'<div><h3 class="text-lg font-extrabold">Projeção de caixa</h3><p class="text-xs text-slate-500">Saldo bancário calculado hoje + recebimentos previstos − obrigações em aberto. Não inclui investimentos nem despesas não cadastradas.</p></div>';
      const metrics=cards([['Saldo de partida',m.opening,'Caixa inicial'],['Receitas previstas',m.income,'A receber','text-emerald-600'],['Compromissos previstos',m.outgo+m.extra,'A pagar + estimativa','text-rose-600'],['Saldo projetado',m.ending,'Estimativa de fim do mês',color]]);
      const assumptions='<form id="planner-extra-form" class="'+panel+' flex flex-wrap gap-3 items-end">'+lbl('Estimativa adicional de gastos por mês (R$)',input('extra','number','min="0" step="0.01" value="'+Number(getPlan().extraExpense)+'" required'))+'<button class="'+button+'">Salvar estimativa</button><p class="text-xs text-slate-500 w-full">Inclua gastos variáveis ainda não cadastrados, sem repetir contas e parcelas já previstas. Pendências anteriores de contas e dívidas entram no primeiro mês; faturas anteriores ao mês atual não são projetadas.</p></form>';
      const rows=p.months.map(x=>'<tr class="border-t border-slate-100 dark:border-slate-800"><td class="p-3 font-semibold">'+monthLabel(x.ym)+'</td><td class="p-3 text-right">'+fmt(x.opening)+'</td><td class="p-3 text-right text-emerald-600">'+fmt(x.income)+'</td><td class="p-3 text-right text-rose-600">'+fmt(x.outgo+x.extra)+'</td><td class="p-3 text-right font-bold '+(x.ending<0?'text-rose-600':'text-emerald-600')+'">'+fmt(x.ending)+'</td></tr>').join('');
      const details=m.events.map(e=>'<div class="flex justify-between gap-3 py-2 border-b border-slate-100 dark:border-slate-800"><span>'+esc(e.label)+' <small class="text-slate-500">'+formatDateBR(e.date)+'</small></span><b class="'+(e.type==='in'?'text-emerald-600':'text-rose-600')+'">'+(e.type==='in'?'+':'−')+fmt(e.amount)+'</b></div>').join('');
      target.innerHTML='<div class="space-y-4">'+headline+metrics+(m.ending<0?'<div class="p-3 rounded-xl bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300 text-xs font-bold">Atenção: as obrigações previstas superam o caixa estimado em '+fmt(-m.ending)+'.</div>':'')+(compact?'':assumptions+'<div class="'+panel+' overflow-auto"><h4 class="font-bold mb-3">Evolução até '+monthLabel(m.ym)+'</h4><table class="w-full text-xs whitespace-nowrap"><thead class="text-slate-500"><tr><th class="text-left p-3">Mês</th><th class="text-right p-3">Inicial</th><th class="text-right p-3">Entradas</th><th class="text-right p-3">Saídas</th><th class="text-right p-3">Final</th></tr></thead><tbody>'+rows+'</tbody></table></div><div class="'+panel+'"><h4 class="font-bold mb-2">Composição do mês</h4><div class="text-xs">'+(details||'Nenhum compromisso previsto.')+'</div></div>')+'</div>';
      if(!compact)el('planner-extra-form').onsubmit=e=>{e.preventDefault();getPlan().extraExpense=Number(new FormData(e.target).get('extra'));persistCurrentVault();renderAll();showToast('Estimativa atualizada!');};
    }
    function status(e){return e.paid?'Pago / recebido':e.date<getTodayISO()?'Vencido':'Previsto';}
    function eventRow(e) {
      const action=e.key&&!e.paid?'<button data-plan-action="settle" data-key="'+esc(e.key)+'" data-month="'+e.date.slice(0,7)+'" class="'+subtle+'">Registrar pagamento</button>':'';
      return '<div class="flex flex-wrap items-center justify-between gap-2 py-3 border-b border-slate-100 dark:border-slate-800"><div class="min-w-0"><p class="font-bold text-xs break-words">'+esc(e.label)+'</p><p class="text-[11px] text-slate-500">'+formatDateBR(e.date)+' • '+status(e)+'</p></div><div class="flex items-center gap-2"><span class="font-bold text-xs '+(e.type==='in'?'text-emerald-600':e.paid?'text-slate-500':'text-rose-500')+'">'+fmt(e.amount)+'</span>'+action+'</div></div>';
    }
    function renderCalendar(){
      const ym=state.selectedMonth, events=planned(ym), [y,m]=ym.split('-').map(Number), first=new Date(y,m-1,1).getDay(), count=new Date(y,m,0).getDate();
      const cells=Array.from({length:first},()=>'<div class="bg-slate-100/50 dark:bg-slate-800/40 min-h-16 rounded-lg"></div>');
      for(let n=1;n<=count;n++){
        const date=dueAt(ym,n), day=events.filter(e=>e.date===date);
        cells.push('<button data-plan-action="day" data-date="'+date+'" class="text-left p-2 min-h-20 rounded-lg border '+(date===getTodayISO()?'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40':'border-slate-100 dark:border-slate-800')+' overflow-hidden hover:border-indigo-400"><span class="text-xs font-bold">'+n+'</span><div class="flex flex-wrap gap-1 mt-2">'+day.slice(0,5).map(e=>'<span title="'+esc(e.label)+'" class="h-2 w-2 rounded-full '+(e.paid?'bg-slate-400':e.type==='in'?'bg-emerald-500':e.date<getTodayISO()?'bg-rose-500':'bg-amber-500')+'"></span>').join('')+(day.length>5?'<small>+'+(day.length-5)+'</small>':'')+'</div></button>');
      }
      el('planner-calendar').innerHTML='<div class="'+panel+'"><div class="flex justify-between items-center mb-4"><button class="'+subtle+'" data-plan-action="month" data-offset="-1" aria-label="Mês anterior">‹</button><h3 class="font-extrabold capitalize">'+monthLabel(ym)+'</h3><button class="'+subtle+'" data-plan-action="month" data-offset="1" aria-label="Próximo mês">›</button></div><div class="grid grid-cols-7 gap-1 text-center mb-1 text-xs font-bold text-slate-500">'+['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].map(x=>'<span>'+x+'</span>').join('')+'</div><div class="grid grid-cols-7 gap-1">'+cells.join('')+'</div><p class="text-[11px] text-slate-500 mt-3">● verde: recebimento · ● âmbar: a pagar · ● vermelho: vencido · ● cinza: concluído</p></div><div class="'+panel+' mt-4"><h4 id="planner-day-title" class="font-extrabold">Agenda do mês</h4><div id="planner-day-list">'+(events.map(eventRow).join('')||'<p class="text-xs text-slate-500 py-5">Nenhum evento neste mês.</p>')+'</div></div>';
    }
    function renderObligations(kind){
      const isDebt=kind==='debts', data=getPlan()[kind], rootEl=el('planner-'+kind), today=getTodayISO(), events=list(state.selectedMonth).filter(e=>e.source===kind);
      const name=isDebt?'dívida / financiamento':'despesa recorrente';
      const fields=lbl('Descrição',input('name','text','maxlength="100" required placeholder="'+(isDebt?'Ex.: Financiamento do carro':'Ex.: Internet')+'"'))+lbl(isDebt?'Valor da parcela (R$)':'Valor mensal (R$)',input('amount','number','min="0.01" max="100000000" step="0.01" required'))+lbl(isDebt?'Vencimento da primeira parcela':'Início da recorrência',input('start','date','value="'+today+'" required'))+(isDebt?lbl('Total de parcelas',input('count','number','min="1" max="1200" step="1" required'))+lbl('Parcelas já pagas antes do cadastro',input('priorPaid','number','min="0" max="1200" step="1" value="0" required')):lbl('Dia de vencimento',input('day','number','min="1" max="31" value="'+Number(today.slice(-2))+'" required'))+lbl('Término (opcional)',input('end','date'))+lbl('Categoria','<select name="category" class="'+field+'">'+categories.map(c=>'<option>'+c+'</option>').join('')+'</select>'))+lbl('Banco padrão',bankSelect());
      const summary=data.map(d=>{
        const paid=isDebt?Math.min(Number(d.count),Number(d.priorPaid||0)+state.transactions.filter(t=>String(t.plannerKey||'').startsWith('debt:'+d.id+':')).length):0;
        const meta=isDebt?paid+' de '+d.count+' parcelas pagas • '+fmt(amount(d.amount)*(Number(d.count)-paid))+' restantes (valor contratual)':'Vence dia '+d.day+' • início '+formatDateBR(d.start)+(d.end?' • fim '+formatDateBR(d.end):'');
        return '<div class="py-3 border-b border-slate-100 dark:border-slate-800"><div class="flex items-center justify-between gap-3"><div><p class="font-extrabold text-sm">'+esc(d.name)+'</p><p class="text-xs text-slate-500 mt-1">'+meta+'</p></div><div class="text-right"><b>'+formatBRL(d.amount)+'</b><div><button data-plan-action="edit" data-kind="'+kind+'" data-id="'+esc(d.id)+'" class="text-xs font-bold text-indigo-500 mr-2">Editar</button><button data-plan-action="remove" data-kind="'+kind+'" data-id="'+esc(d.id)+'" class="text-xs font-bold text-rose-500">Remover</button></div></div></div>'+(isDebt?'<div class="h-2 mt-3 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden"><div class="h-full bg-indigo-500" style="width:'+Math.max(0,Math.min(100,paid/Number(d.count)*100))+'%"></div></div>':'')+'</div>';
      }).join('');
      rootEl.innerHTML='<div class="grid grid-cols-1 xl:grid-cols-3 gap-4"><form id="planner-'+kind+'-form" class="'+panel+' space-y-3"><h3 class="font-extrabold">Cadastrar '+name+'</h3><input type="hidden" name="id">'+fields+'<button class="'+button+' w-full">Salvar</button><button type="button" data-plan-action="reset" data-kind="'+kind+'" class="'+subtle+' w-full">Cancelar edição</button></form><div class="xl:col-span-2 space-y-4"><div class="'+panel+'"><h3 class="font-extrabold">Meus cadastros</h3><p class="text-xs text-slate-500 mt-1">'+(isDebt?'Valor contratual restante: soma das parcelas, não saldo para quitação antecipada.':'As contas são previstas mensalmente; nenhum lançamento é criado sem confirmação.')+'</p><div class="mt-2">'+(summary||'<p class="text-xs text-slate-500 py-6">Nenhum cadastro.</p>')+'</div></div><div class="'+panel+'"><h3 class="font-extrabold">Vencimentos de '+monthLabel(state.selectedMonth)+'</h3>'+ (events.map(eventRow).join('')||'<p class="text-xs text-slate-500 py-6">Nenhum vencimento no mês.</p>')+'</div></div></div>';
      const form=el('planner-'+kind+'-form');
      form.onsubmit=e=>{
        e.preventDefault();
        const f=Object.fromEntries(new FormData(form)), id=f.id||crypto.randomUUID(), old=data.find(d=>d.id===id);
        if(!f.name.trim()||!f.start||Number(f.amount)<=0||!state.profile.banks.some(b=>b.id===f.bankId))return showToast('Confira os campos.','warning');
        const item={id,name:f.name.trim(),amount:Number(f.amount),start:f.start,bankId:f.bankId};
        if(isDebt){
          item.count=Number(f.count);item.priorPaid=Number(f.priorPaid);
          if(!Number.isInteger(item.count)||!Number.isInteger(item.priorPaid)||item.priorPaid<0||item.priorPaid>item.count)return showToast('Confira o número de parcelas.','warning');
        }else{
          item.day=Number(f.day);item.end=f.end||'';item.category=f.category;
          if(item.end&&item.end<item.start)return showToast('A data final deve ser posterior ao início.','warning');
        }
        // Não mudar datas, valores ou quantidade de uma série com pagamentos registrados.
        if(old&&state.transactions.some(t=>String(t.plannerKey||'').startsWith((isDebt?'debt:':'rec:')+id+':'))){
          const keys=isDebt?['start','amount','count','priorPaid']:['start','amount','day'];
          if(keys.some(k=>old[k]!==item[k]))return showToast('Já existem pagamentos. Preserve valores e datas da série original.','warning');
        }
        if(old)data.splice(data.indexOf(old),1,item);else data.push(item);
        persistCurrentVault();renderAll();showToast('Cadastro salvo!');
      };
    }
    function openPayment(key,ym){
      const e=list(ym).find(x=>x.key===key&&!x.paid);if(!e)return;
      const dlg=el('planner-payment-dialog'), form=el('planner-payment-form');
      const eligible=t=>t.type==='saida'&&t.method!=='Crédito'&&!t.plannerKey&&!/^(tx_inv_|tx_sav_|tx_upc_)/.test(t.id||'')&&amount(t.amount)===e.amount&&t.date<=getTodayISO();
      const candidates=state.transactions.filter(eligible);
      el('planner-payment-body').innerHTML='<p class="text-sm font-bold mb-3">'+esc(e.label)+' · '+fmt(e.amount)+'</p>'+lbl('Vincular despesa existente (evita duplicidade)','<select name="existing" class="'+field+'"><option value="">Criar novo lançamento</option>'+candidates.map(t=>'<option value="'+esc(t.id)+'">'+formatDateBR(t.date)+' • '+esc(t.description)+' • '+formatBRL(t.amount)+'</option>').join('')+'</select>')+lbl('Banco (para novo lançamento)',bankSelect())+lbl('Forma de pagamento','<select name="method" class="'+field+'"><option>Pix</option><option>Débito</option><option>Transferência</option></select>')+lbl('Data efetiva do pagamento',input('date','date','max="'+getTodayISO()+'" value="'+getTodayISO()+'" required'))+'<p class="text-xs text-slate-500">Apenas registra o pagamento no controle; não movimenta dinheiro real.</p>';
      if(e.bankId)form.elements.bankId.value=e.bankId;
      form.onsubmit=ev=>{
        ev.preventDefault(); const current=list(ym).find(x=>x.key===key&&!x.paid);if(!current)return;
        const f=Object.fromEntries(new FormData(form));
        if(f.existing){const t=state.transactions.find(x=>x.id===f.existing&&eligible(x));if(!t)return showToast('Lançamento indisponível.','warning');t.plannerKey=key;}
        else {
          if(!f.date||f.date>getTodayISO()||!state.profile.banks.some(b=>b.id===f.bankId))return showToast('Confira banco e data.','warning');
          state.transactions.unshift({id:crypto.randomUUID(),date:f.date,type:'saida',bankId:f.bankId,destBankId:'',method:f.method,installments:1,description:current.label,category:current.category||'Outros',amount:value(current.amount),plannerKey:key,createdAt:Date.now()});
        }
        dlg.close();persistCurrentVault();renderAll();showToast('Pagamento registrado!');
      };
      dlg.showModal();
    }
    function handle(e){
      const b=e.target.closest('[data-plan-action]');if(!b)return;
      const {planAction:action,kind,id,key,month,date,offset}=b.dataset;
      if(action==='month'){deps.setMonth(monthAt(state.selectedMonth,Number(offset)));return;}
      if(action==='day'){const events=planned(state.selectedMonth).filter(x=>x.date===date);el('planner-day-title').textContent='Agenda de '+formatDateBR(date);el('planner-day-list').innerHTML=events.map(eventRow).join('')||'<p class="text-xs text-slate-500 py-6">Nenhum evento neste dia.</p>';return;}
      if(action==='settle'){openPayment(key,month);return;}
      if(action==='reset'){renderObligations(kind);return;}
      const d=getPlan()[kind]?.find(x=>x.id===id);if(!d)return;
      if(action==='edit'){const form=el('planner-'+kind+'-form');Object.entries(d).forEach(([k,v])=>{if(form.elements[k])form.elements[k].value=v;});form.scrollIntoView({behavior:'smooth',block:'start'});}
      if(action==='remove')showConfirm('Remover cadastro?','Isso remove previsões futuras e pendentes. Lançamentos efetivamente realizados serão preservados.').then(ok=>{if(!ok)return;getPlan()[kind]=getPlan()[kind].filter(x=>x.id!==id);persistCurrentVault();renderAll();showToast('Cadastro removido.');});
    }
    document.addEventListener('click',handle);
    return {render(){projectionHtml('planner-dashboard',true);projectionHtml('planner-forecast');renderCalendar();renderObligations('recurring');renderObligations('debts');},projection};
  }
  const api={empty,normalize,entries,monthAt,dueAt,createFinancialPlanner};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.FinPlanner=api;
})(typeof window!=='undefined'?window:globalThis);
