// Authenticated profile is the only source of ownership. Drafts stay in this browser session.
(() => {
  const fields = () => [...document.querySelectorAll('#t-sales input, #t-sales select, #t-sales textarea, #t-day input, #t-day textarea')];
  const key = profile => 'bm-draft-v2:'+profile;
  const reset = () => {
    for(const el of fields()) {
      if(el.type==='checkbox')el.checked=false;
      else if(el.tagName==='SELECT')el.selectedIndex=0;
      else el.value='';
    }
  };
  let dirty=false,refreshApproved=false;
  const dirtyForms=new Set();
  window.bmDrafts={
    beforeChange(){if(currentUser && currentUser!=='boss')this.persist();reset();dirty=false;dirtyForms.clear();},
    persist(){
      if(!currentUser || currentUser==='boss')return;
      const values=Object.fromEntries(fields().map(el=>[el.id,el.type==='checkbox'?el.checked:el.value]));
      try{sessionStorage.setItem(key(currentUser),JSON.stringify({values,day:today(),dirtyForms:[...dirtyForms]}));}catch{}
    },
    restore(profile){
      try{
        const draft=JSON.parse(sessionStorage.getItem(key(profile))||'null');
        if(!draft)return;
        for(const form of draft.dirtyForms||[])if(form==='s-'||form==='d-'&&draft.day===today())dirtyForms.add(form);
        for(const el of fields()) {
          if(el.id.startsWith('d-') && draft.day!==today())continue;
          if(Object.prototype.hasOwnProperty.call(draft.values,el.id)){if(el.type==='checkbox')el.checked=!!draft.values[el.id];else el.value=draft.values[el.id];}
        }
      }catch{}
    },
    clearSaved(prefix){
      dirtyForms.delete(prefix);
      try{
        const draft=JSON.parse(sessionStorage.getItem(key(currentUser))||'null');
        if(draft){for(const name of Object.keys(draft.values))if(name.startsWith(prefix))delete draft.values[name];draft.dirtyForms=[...dirtyForms];sessionStorage.setItem(key(currentUser),JSON.stringify(draft));}
      }catch{}
    },
    hasUnsavedChanges:()=>dirty||dirtyForms.size>0,
    prepareRefresh(){this.persist();refreshApproved=true;},
    isDirty:()=>dirty,
    resetDirty:()=>{dirty=false;}
  };
  const trackChange=event=>{
    if(event.target.closest('#edit-modal'))dirty=true;
    if(event.target.closest('#t-sales, #t-day')){
      dirtyForms.add(event.target.id.startsWith('d-')?'d-':'s-');
      window.bmDrafts.persist();
    }
  };
  document.addEventListener('input',trackChange);
  document.addEventListener('change',trackChange);
  window.addEventListener('beforeunload',event=>{
    window.bmDrafts.persist();
    if(!refreshApproved&&(dirty||saving)){event.preventDefault();event.returnValue='';}
  });
})();
