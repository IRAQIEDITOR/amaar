(() => {
  const cloudForm = document.getElementById('emisForm');
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let mode = 'new', appCode = '', editPhone = '', busy = false, savedAttachmentsAvailable = false;
  window.emisSavedAttachmentsAvailable=false;window.emisAttachmentsChanged=false;window.emisNewAttachmentIds={};
  const api = (path, options={}) => fetch(`/api/${path}`, { credentials:'same-origin', ...options });
  let submissionsPaused=false;
  const pauseNotice=document.getElementById('submissionPausedNotice');
  async function refreshSubmissionPause(){try{const response=await api('public/submission-status');if(!response.ok)return;const data=await response.json();submissionsPaused=!!data.paused;if(pauseNotice)pauseNotice.hidden=!submissionsPaused}catch{}}
  cloudForm.addEventListener('submit',event=>{if(!submissionsPaused||mode!=='new')return;event.preventDefault();event.stopImmediatePropagation();const box=document.getElementById('errorBox');box.textContent='التقديم متوقف مؤقتًا من قبل إدارة المدرسة. حاول مرة أخرى لاحقًا.';box.classList.add('show');pauseNotice?.scrollIntoView({behavior:'smooth',block:'center'})},true);
  refreshSubmissionPause();
  function submissionVisitorId(){const key='emis-submission-device';let id=localStorage.getItem(key);if(!/^[a-f0-9]{48}$/i.test(id||'')){id=Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,'0')).join('');localStorage.setItem(key,id)}return id;}
  const labels = {firstName:'اسم الطالب',fatherName:'اسم الأب',paternalGrandfather:'اسم والد الأب',paternalGreatGrandfather:'اسم جد الأب',surname:'اللقب',motherName:'اسم الأم',maternalGrandfather:'اسم والد الأم',maternalGreatGrandfather:'اسم جد الأم',year:'سنة التولد',month:'شهر التولد',day:'يوم التولد',idType:'نوع الهوية',idNumber:'رقم البطاقة / الهوية',idIssuer:'جهة الإصدار',idRegister:'السجل',idPage:'الصحيفة',idOtherType:'نوع الوثيقة الأخرى',idCivilNumber:'رقم هوية الأحوال',nationality:'الجنسية',birthCountry:'دولة التولد',birthPlace:'مسقط الرأس',motherTongue:'لغة الأم',marital:'الحالة الاجتماعية',blood:'فئة الدم',religion:'الديانة',phone:'رقم الهاتف',studyLanguage:'لغة الدراسة',special:'الاحتياجات الخاصة',specialOther:'تفاصيل الاحتياج',living:'المستوى المعيشي',welfare:'الرعاية الاجتماعية',grade:'الصف الدراسي',section:'الشعبة',governorate:'المحافظة',city:'المدينة / القرية',district:'الحي',mahalla:'المحلة',alley:'الزقاق',landmark:'أقرب نقطة دالة',studentDocType:'نوع مستمسك الطالب',fatherStatus:'حالة الأب',fatherDocType:'نوع مستمسك الأب',motherStatus:'حالة الأم',motherDocType:'نوع مستمسك الأم'};
  const randomCode = () => { const b=new Uint8Array(7); crypto.getRandomValues(b); return Array.from(b,x=>alphabet[x&31]).join(''); };
  const status = (text, error=false) => { const el=document.getElementById('pdfStatus'); el.textContent=text; el.style.color=error?'#a93630':'#687776'; };
  function serialize() {
    const values={}, fieldLabels={};
    const controls=[...cloudForm.querySelectorAll('input,select,textarea'),...document.querySelectorAll('#attachmentsView select')];
    for(const el of controls) {
      if(['file','submit','reset','button'].includes(el.type)) continue;
      const key=(el.type==='radio'||el.type==='checkbox')?(el.name||el.id):(el.id||el.name); if(!key)continue;
      const label=el.id?cloudForm.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent:null;
      fieldLabels[key] ||= labels[key] || label?.replace('*','').trim() || key;
      if(el.type==='radio'){if(el.checked)values[key]=el.value;else if(!(key in values))values[key]='';}
      else if(el.type==='checkbox'){values[key] ||= [];if(el.checked)values[key].push(el.value);}
      else values[key]=el.value;
    }
    return {values,labels:fieldLabels};
  }
  function fill(values={}) {
    const normalized={...values};
    const rawType=String(normalized.idType??normalized.identityType??'').trim().toLowerCase();
    normalized.idType=rawType.includes('national')||rawType.includes('بطاقة')?'national':rawType.includes('civil')||rawType.includes('احوال')||rawType.includes('أحوال')||rawType.includes('جنسية')?'civil':rawType.includes('other')||rawType.includes('أخرى')?'other':rawType;
    const alias=(...keys)=>{for(const key of keys){const value=normalized[key];if(value!==undefined&&value!==null&&String(value)!=='')return value}return ''};
    normalized.idNumber=alias('idNumber','nationalCardNumber','nationalIdNumber','cardNumber','identityNumber','civilNumber','idCivilNumber');
    normalized.idCivilNumber=alias('idCivilNumber','civilIdNumber','civilNumber');
    normalized.idRegister=alias('idRegister','registerNumber','recordNumber');
    normalized.idPage=alias('idPage','pageNumber','sheetNumber');
    normalized.idIssuer=alias('idIssuer','issuingAuthority','issueAuthority');
    normalized.idOtherType=alias('idOtherType','otherDocumentType','documentTypeOther');
    normalized.birthYear=alias('birthYear','year')||normalized.birthYear||'';
    normalized.birthDay=alias('birthDay','day')||normalized.birthDay||'';
    const monthRaw=String(alias('birthMonth','month')||'').trim().replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    const monthMap={'كانون الثاني':'1','يناير':'1','شباط':'2','فبراير':'2','آذار':'3','مارس':'3','نيسان':'4','أبريل':'4','ابريل':'4','أيار':'5','مايو':'5','حزيران':'6','يونيو':'6','تموز':'7','يوليو':'7','آب':'8','أغسطس':'8','اغسطس':'8','أيلول':'9','سبتمبر':'9','تشرين الأول':'10','أكتوبر':'10','اكتوبر':'10','تشرين الثاني':'11','نوفمبر':'11','كانون الأول':'12','ديسمبر':'12'};
    normalized.birthMonth=/^\d+$/.test(monthRaw)?String(parseInt(monthRaw,10)):monthMap[monthRaw]||monthRaw;
    for(const el of cloudForm.querySelectorAll('input[name="idType"]')) if(el.value===normalized.idType){el.checked=true;el.dispatchEvent(new Event('change',{bubbles:true}));}
    const controls=[...cloudForm.querySelectorAll('input,select,textarea'),...document.querySelectorAll('#attachmentsView select')];
    for(const el of controls) {
      if(['file','submit','reset','button'].includes(el.type)||el.name==='idType')continue;
      const key=(el.type==='radio'||el.type==='checkbox')?(el.name||el.id):(el.id||el.name);if(!(key in normalized))continue;
      const v=normalized[key];
      if(el.type==='radio')el.checked=String(v)===el.value;
      else if(el.type==='checkbox')el.checked=Array.isArray(v)?v.includes(el.value):Boolean(v);
      else el.value=Array.isArray(v)?v.join('، '):String(v??'');
    }
    for(const el of controls)if(el.name!=='idType')el.dispatchEvent(new Event('change',{bubbles:true}));
    // Reapply identity values after dynamic identity controls finish rebuilding.
    for(const key of ['idNumber','idCivilNumber','idRegister','idPage','idIssuer','idOtherType']){const el=document.getElementById(key);if(el&&normalized[key]!==undefined)el.value=String(normalized[key]??'');}
    const birthYear=document.getElementById('birthYear'),birthMonth=document.getElementById('birthMonth'),birthDay=document.getElementById('birthDay');
    if(birthYear&&birthMonth&&birthDay&&(normalized.birthYear||normalized.birthMonth||normalized.birthDay)){
      if(normalized.birthYear)birthYear.value=String(normalized.birthYear);
      if(normalized.birthMonth)birthMonth.value=String(normalized.birthMonth);
      birthYear.dispatchEvent(new Event('change',{bubbles:true}));birthMonth.dispatchEvent(new Event('change',{bubbles:true}));
      if(normalized.birthDay){const dayNumber=parseInt(String(normalized.birthDay).replace(/[^0-9]/g,''),10);if(Number.isFinite(dayNumber))birthDay.value=String(dayNumber);}
    }
  }
  async function loadSavedPdf(code,phone='') {
    if(!window.pdfjsLib)throw Error('عارض المستندات غير متاح. حدّث الصفحة وحاول مرة أخرى.');
    const path=mode==='admin-edit'?`admin/pdf/${encodeURIComponent(code)}`:`student/pdf/${encodeURIComponent(code)}`;
    const response=await api(path);if(!response.ok){const data=await response.json().catch(()=>({}));throw Error(data.error||'تعذر تحميل ملف الطالب');}
    pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    return await pdfjsLib.getDocument({data:await response.arrayBuffer()}).promise;
  }
  async function normalizePortraitCrop(blob) {
    const url=URL.createObjectURL(blob);
    try {
      const image=await new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('تعذر فتح الصورة المحفوظة.'));img.src=url});
      const targetRatio=4/5,sourceRatio=image.naturalWidth/image.naturalHeight;
      if(Math.abs(sourceRatio-targetRatio)<.005)return blob;
      let sx=0,sy=0,sw=image.naturalWidth,sh=image.naturalHeight;
      if(sourceRatio>targetRatio){sw=Math.round(sh*targetRatio);sx=Math.round((image.naturalWidth-sw)/2)}
      else{sh=Math.round(sw/targetRatio);sy=Math.round((image.naturalHeight-sh)/2)}
      const scale=Math.min(1,3000/Math.max(sw,sh)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(sw*scale));canvas.height=Math.max(1,Math.round(sh*scale));
      canvas.getContext('2d').drawImage(image,sx,sy,sw,sh,0,0,canvas.width,canvas.height);
      for(const quality of [.94,.90,.86,.82]){const cropped=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));if(cropped&&cropped.size<=1024*1024)return cropped}
      return await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.78));
    } finally {URL.revokeObjectURL(url)}
  }
  async function restoreStudentPortrait(code,phone='') {
    if(typeof photoData==='undefined')return false;
    window.emisStudentPortraitFile=null;photoData='';
    const path=mode==='admin-edit'?`admin/photo/${encodeURIComponent(code)}`:`student/photo/${encodeURIComponent(code)}`;
    try {
      const response=await api(path);
      if(response.ok){
        const blob=await normalizePortraitCrop(await response.blob());
        photoData=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('تعذر قراءة الصورة المحفوظة.'));reader.readAsDataURL(blob)});
        window.emisStudentPortraitFile=blob;
        const preview=document.getElementById('photoPreview');if(preview){preview.innerHTML=`<img alt="صورة الطالب" src="${photoData}" style="width:100%;height:100%;object-fit:cover">`;preview.classList.remove('photo-required')}
        return true;
      }
    } catch {}
    const preview=document.getElementById('photoPreview');if(preview){preview.textContent='الصورة الأصلية غير محفوظة؛ أعد إرفاق صورة الطالب.';preview.classList.add('photo-required')}
    return false;
  }
  async function restoreStudentAttachments(pdf) {
    if(!pdf||pdf.numPages<2)return false;
    for(const key of Object.keys(attachmentData))delete attachmentData[key];
    for(const key of Object.keys(attachmentPreviewData))delete attachmentPreviewData[key];
    drawAttachmentCards();
    const pageWidth=2480,pageHeight=3508,ppm=pageWidth/210,margin=10*ppm,gap=3*ppm;
    const people=[{front:'studentFront',back:'studentBack',type:studentDocType(),alive:true},
      {front:'fatherFront',back:'fatherBack',type:document.getElementById('fatherDocType').value,alive:!parentDeceased('father')},
      {front:'motherFront',back:'motherBack',type:document.getElementById('motherDocType').value,alive:!parentDeceased('mother')}].filter(p=>p.alive);
    let attachmentPage=1,y=margin;const pageCache=new Map();
    const renderPage=async pageNo=>{
      if(pageCache.has(pageNo))return pageCache.get(pageNo);
      const page=await pdf.getPage(pageNo+1),base=page.getViewport({scale:1}),viewport=page.getViewport({scale:pageWidth/base.width}),canvas=document.createElement('canvas');
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;pageCache.set(pageNo,canvas);return canvas;
    };
    const savePreview=(id,canvas)=>{
      const src=canvas.toDataURL('image/jpeg',.95);attachmentData[id]=src;attachmentPreviewData[id]=src;
      const preview=document.getElementById(`preview-${id}`);if(preview)preview.innerHTML=`<img src="${src}" alt="المستمسك المحفوظ">`;
      const view=attachmentGrid.querySelector(`[data-doc-view="${id}"]`),crop=attachmentGrid.querySelector(`[data-doc-crop="${id}"]`);if(view)view.hidden=false;if(crop)crop.hidden=false;
    };
    for(const person of people){
      const cardW=87*ppm,cardH=(person.type==='national'?56:100)*ppm,bottom=pageHeight-margin;
      if(y+cardH>bottom){attachmentPage++;y=margin}
      const page=await renderPage(attachmentPage),left=(pageWidth-(cardW*2+gap))/2;
      for(const [id,x] of [[person.back,left],[person.front,left+cardW+gap]]){
        const crop=document.createElement('canvas');crop.width=Math.round(cardW);crop.height=Math.round(cardH);
        crop.getContext('2d').drawImage(page,x,y,cardW,cardH,0,0,crop.width,crop.height);savePreview(id,crop);
      }
      y+=cardH+5*ppm;
    }
    let deathPage=attachmentPage+2;
    for(const who of ['father','mother'])if(parentDeceased(who)&&deathPage<=pdf.numPages){const page=await pdf.getPage(deathPage),viewport=page.getViewport({scale:pageWidth/page.getViewport({scale:1}).width}),canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;savePreview(`${who}Death`,canvas);deathPage++;}
    refreshAttachmentVisibility();return true;
  }
  function showResult() {
    const attachments=document.getElementById('attachmentsView');
    attachments.hidden=true;attachments.style.display='';cloudForm.style.display='';
    document.getElementById('formView').style.display='none';document.getElementById('resultView').style.display='block';
    document.getElementById('serialNumber').textContent=appCode;window.scrollTo({top:0,behavior:'smooth'});
  }
  function saveButton(text,handler) {
    let button=document.getElementById('cloudSaveButton');
    if(!button){button=document.createElement('button');button.id='cloudSaveButton';button.className='btn primary';document.querySelector('.result-tools').prepend(button);}
    button.textContent=text;button.onclick=handler;button.hidden=false;
  }
  const submissionCooldownKey='emis-submission-wait-until', submissionCooldownMs=15*60*1000;
  let cooldownTicker=null;
  function showSubmissionSuccess(pdfUrl){
    const style=document.createElement('style');style.textContent='.submission-success-overlay{position:fixed;inset:0;z-index:25000;background:#102522b8;display:grid;place-items:center;padding:18px}.submission-success-card{width:min(100%,430px);background:#fff;border-radius:16px;padding:24px;text-align:center;box-shadow:0 18px 55px #0004}.submission-success-card h2{margin:0 0 8px;color:#0b655d}.submission-success-card p{margin:6px 0 16px;color:#526260}.submission-success-card a{display:block;width:100%;padding:12px;font-size:16px;text-decoration:none}';document.head.appendChild(style);
    const overlay=document.createElement('div');overlay.className='submission-success-overlay';overlay.innerHTML='<section class="submission-success-card" role="dialog" aria-modal="true" aria-labelledby="submissionSuccessTitle"><h2 id="submissionSuccessTitle">تم التقديم بنجاح</h2><p>شكراً لك.</p><a id="successPrintLink" class="btn primary" target="_blank" rel="noopener">طباعة الاستمارة</a></section>';document.body.appendChild(overlay);overlay.querySelector('#successPrintLink').href=pdfUrl;
  }
  function showSubmissionLoading(){let overlay=document.getElementById('submissionLoadingOverlay');if(!overlay){const style=document.createElement('style');style.textContent='.submission-loading-overlay{position:fixed;inset:0;z-index:24000;background:#102522b8;display:grid;place-items:center;padding:18px}.submission-loading-overlay[hidden]{display:none}.submission-loading-card{width:min(100%,390px);background:#fff;border-radius:16px;padding:26px;text-align:center;box-shadow:0 18px 55px #0004}.submission-loading-card h2{margin:14px 0 4px;color:#084e49;font-size:19px}.submission-loading-card p{margin:0;color:#687776;font-size:14px}.submission-loader{width:42px;height:42px;margin:auto;border:4px solid #dcece8;border-top-color:#0b655d;border-radius:50%;animation:submission-spin .8s linear infinite}@keyframes submission-spin{to{transform:rotate(360deg)}}';document.head.appendChild(style);overlay=document.createElement('div');overlay.id='submissionLoadingOverlay';overlay.className='submission-loading-overlay';overlay.innerHTML='<section class="submission-loading-card" role="status" aria-live="polite"><div class="submission-loader"></div><h2>جاري إرسال الاستمارة</h2><p>انتظر حتى يكتمل التقديم، لا تغلق الصفحة.</p></section>';document.body.appendChild(overlay)}overlay.hidden=false}
  function hideSubmissionLoading(){const overlay=document.getElementById('submissionLoadingOverlay');if(overlay)overlay.hidden=true}
  function showCooldownUntil(until){
    const overlayId='emisSubmissionCooldown';let overlay=document.getElementById(overlayId);
    if(!overlay){const style=document.createElement('style');style.textContent='.submission-cooldown-overlay{position:fixed;inset:0;z-index:26000;background:#102522b8;display:grid;place-items:center;padding:18px}.submission-cooldown-card{width:min(100%,430px);background:#fff;border-radius:16px;padding:24px;text-align:center;box-shadow:0 18px 55px #0004}.submission-cooldown-card h2{margin:0 0 8px;color:#084e49}.submission-cooldown-card p{margin:8px 0 16px;color:#526260;font-size:15px}.submission-cooldown-card strong{color:#a36a0a;font-size:20px}';document.head.appendChild(style);overlay=document.createElement('div');overlay.id=overlayId;overlay.className='submission-cooldown-overlay';overlay.innerHTML='<section class="submission-cooldown-card" role="dialog" aria-modal="true" aria-labelledby="submissionCooldownTitle"><h2 id="submissionCooldownTitle">انتظار قبل تقديم استمارة جديدة</h2><p id="submissionCooldownText"></p><button id="editDuringCooldown" type="button" class="btn secondary">لدي استمارة سابقة وأريد تعديلها</button><button id="submissionCooldownDone" type="button" class="btn primary" hidden>بدء استمارة جديدة</button></section>';overlay.querySelector('#editDuringCooldown').addEventListener('click',()=>{overlay.remove();document.getElementById('showEditSearch')?.click();document.getElementById('editSearchBox')?.scrollIntoView({behavior:'smooth',block:'center'})});document.body.appendChild(overlay);overlay.querySelector('#submissionCooldownDone').addEventListener('click',()=>location.reload())}
    const message=overlay.querySelector('#submissionCooldownText'),done=overlay.querySelector('#submissionCooldownDone');overlay.hidden=false;if(cooldownTicker)clearInterval(cooldownTicker);
    const tick=()=>{const remaining=Math.max(0,Math.ceil((until-Date.now())/1000));if(remaining<=0){try{localStorage.removeItem(submissionCooldownKey)}catch(e){}message.textContent='انتهى وقت الانتظار. تقدر الآن تقدم استمارة جديدة.';done.hidden=false;if(cooldownTicker)clearInterval(cooldownTicker);return}const mins=Math.floor(remaining/60),secs=remaining%60;message.innerHTML='باقي <strong>'+String(mins).padStart(2,'0')+':'+String(secs).padStart(2,'0')+'</strong> قبل تقديم استمارة جديدة.'};tick();cooldownTicker=setInterval(tick,1000)
  }
  function showStoredCooldown(){if(new URLSearchParams(location.search).has('adminEdit'))return;try{const until=Number(localStorage.getItem(submissionCooldownKey)||0);if(until>Date.now())showCooldownUntil(until)}catch(e){}}
  document.getElementById('pdfClose')?.addEventListener('click',showStoredCooldown);
  window.addEventListener('pageshow',showStoredCooldown);
  window.addEventListener('focus',showStoredCooldown);
  async function renderPdf(formOnly=false) {
    prepareA4Print();
    try {
      if(document.fonts?.ready)await Promise.race([document.fonts.ready,new Promise(r=>setTimeout(r,1500))]);
      await waitForPaperImages();
      const canvas=await renderFormPageCanvas();
      const pages=[canvas.toDataURL('image/jpeg',.95)];if(!formOnly)pages.push(...await buildAttachmentPages());
      return pdfFromJpegs(pages,canvas.width,canvas.height);
    } finally {resetA4Print();}
  }
  async function postPdf(path,payload,pdf) {
    const data=new FormData();data.append('payload',JSON.stringify(payload));data.append('pdf',pdf,'application.pdf');const portrait=window.emisStudentPortraitFile;if(portrait instanceof Blob)data.append('portrait',portrait,portrait.name||'student-photo');
    const r=await api(path,{method:'POST',body:data}),d=await r.json().catch(()=>({}));if(!r.ok){const error=new Error(d.error||'تعذر الحفظ');if(Number(d.waitSeconds)>0)error.waitSeconds=Number(d.waitSeconds);throw error}return d;
  }
  async function saveStudent() {
    if(busy)return;const isNewSubmission=mode==='new';if(isNewSubmission)showSubmissionLoading();busy=true;const button=document.getElementById('cloudSaveButton');if(button)button.disabled=true;
    try {
      const keepAttachments=mode==='student-edit'&&savedAttachmentsAvailable&&!window.emisAttachmentsChanged;const pdf=await renderPdf(keepAttachments),data=await postPdf('student/save',{code:appCode,mode:mode==='student-edit'?'edit':mode==='archive-edit'?'restore':'create',authPhone:mode==='student-edit'?editPhone:'',keepAttachments,visitorId:mode==='new'?submissionVisitorId():undefined,...serialize()},pdf);await window.emisClearLocalDraft?.();window.emisStudentPortraitFile=null;
      mode='student-edit';appCode=data.code;editPhone=serialize().values.phone||editPhone;savedAttachmentsAvailable=true;window.emisSavedAttachmentsAvailable=true;window.emisAttachmentsChanged=false;window.emisNewAttachmentIds={};document.getElementById('serialNumber').textContent=appCode;
      status(data.restoredFromArchive?`تم تحديث استمارة الدفعة السابقة. رمزها ${appCode}، وظهرت عند الأدمن كمعدّلة.`:`تم الحفظ. رمز الاستمارة ${appCode}؛ احتفظ به إذا احتجت التعديل لاحقاً.`);
      if(isNewSubmission){hideSubmissionLoading();try{localStorage.setItem(submissionCooldownKey,String(Date.now()+submissionCooldownMs))}catch(e){}if(button)button.hidden=true;const pdfUrl='/api/student/pdf/'+encodeURIComponent(appCode);showSubmissionSuccess(pdfUrl)}else saveButton('حفظ التعديلات',saveStudent);
    } catch(e) {hideSubmissionLoading();status(`${e.message} اضغط إعادة المحاولة لحفظها.`,true);saveButton('إعادة المحاولة',saveStudent);if(e.waitSeconds>0){const until=Date.now()+e.waitSeconds*1000;try{localStorage.setItem(submissionCooldownKey,String(until))}catch(err){}showCooldownUntil(until)}}
    finally {hideSubmissionLoading();busy=false;if(button)button.disabled=false;}
  }
  async function saveAdmin() {
    if(busy)return;busy=true;const button=document.getElementById('cloudSaveButton');if(button)button.disabled=true;
    try {
      const pdf=await renderPdf(true),data=await postPdf(`admin/update/${encodeURIComponent(appCode)}`,serialize(),pdf);
      status(`تم حفظ تعديل الأدمن بتاريخ ${new Date(data.updatedAt).toLocaleString('ar-IQ')}، والمستمسكات بقيت كما هي.`);saveButton('تم الحفظ — حفظ مرة أخرى',saveAdmin);
    } catch(e) {status(e.message,true);}
    finally {busy=false;if(button)button.disabled=false;}
  }
  function addStudentEditBox() {
    const intro=document.querySelector('#formView .intro');if(!intro)return;
    const box=document.createElement('section');box.className='card';box.style.cssText='margin-bottom:16px;padding:14px 18px';
    box.innerHTML='<div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap"><strong style="color:#084e49">تعديل استمارة سابقة</strong><button id="showEditSearch" type="button" class="btn secondary">بحث برقم الاستمارة</button><div id="editSearchBox" hidden style="display:flex;gap:7px;flex:1;min-width:220px"><input id="editCode" maxlength="7" placeholder="رقم الاستمارة من 7 أحرف وأرقام" autocomplete="off" style="height:40px;border:1px solid #cbd9d6;border-radius:8px;padding:6px 10px;font:inherit;min-width:0;flex:1"><button id="findEdit" type="button" class="btn primary">بحث</button></div></div><p id="editMessage" style="margin:5px 0 0;font-size:12px;color:#687776"></p><button id="showSavedAttachments" type="button" class="btn secondary" hidden style="margin-top:8px">عرض صور المستمسكات المحفوظة</button>';
    intro.after(box);
    box.querySelector('#showEditSearch').onclick=()=>{box.querySelector('#editSearchBox').hidden=false;box.querySelector('#editCode').focus();};
    box.querySelector('#showSavedAttachments').onclick=()=>{
      const view=document.getElementById('attachmentsView');
      cloudForm.style.display='none';view.hidden=false;view.style.display='block';
      view.scrollIntoView({behavior:'smooth',block:'start'});
    };
    box.querySelector('#findEdit').onclick=async()=>{
      const code=box.querySelector('#editCode').value.replace(/[\s-]/g,'').toUpperCase(),msg=box.querySelector('#editMessage'),savedButton=box.querySelector('#showSavedAttachments');
      savedButton.hidden=true;
      if(!/^[A-Z0-9]{7}$/.test(code)){msg.textContent='رقم الاستمارة يتكون من سبعة أحرف وأرقام.';msg.style.color='#a93630';return;}
      msg.textContent='جارٍ البحث…';
      try{
        const r=await api(`student/${code}`),d=await r.json();if(!r.ok)throw Error(d.error||'لم نعثر على استمارة بهذا الرقم.');
        window.emisDraftDisable?.();appCode=code;editPhone=String(d.values?.phone||'');mode=d.archived?'archive-edit':'student-edit';photoData='';window.emisStudentPortraitFile=null;fill(d.values);
        let savedPdf=null,portraitRestored=false,hasSavedAttachments=false,pdfError='';
        if(d.archived){
          for(const key of Object.keys(attachmentData))delete attachmentData[key];
          for(const key of Object.keys(attachmentPreviewData))delete attachmentPreviewData[key];
          drawAttachmentCards();
          const preview=document.getElementById('photoPreview');if(preview){preview.textContent='أعد إرفاق صورة الطالب من جديد.';preview.classList.add('photo-required')}
          savedAttachmentsAvailable=false;window.emisSavedAttachmentsAvailable=false;window.emisAttachmentsChanged=true;window.emisNewAttachmentIds={};
          document.getElementById('savedAttachmentsNote').hidden=true;savedButton.hidden=true;
          msg.textContent='هذه استمارة من دفعة سابقة. عُبئت معلومات الطالب ورقم الاستمارة؛ أعد إرفاق صورة الطالب وجميع المستمسكات ثم احفظ التعديل بنفس الرقم.';
          msg.style.color='#795515';
        }else{
          try{
            savedPdf=await loadSavedPdf(code);
            portraitRestored=await restoreStudentPortrait(code);
            hasSavedAttachments=await restoreStudentAttachments(savedPdf);
          }catch(e){pdfError=e.message||'تعذر تحميل المرفقات المحفوظة.';}
          savedAttachmentsAvailable=!!savedPdf&&savedPdf.numPages>1;window.emisSavedAttachmentsAvailable=savedAttachmentsAvailable;window.emisAttachmentsChanged=false;window.emisNewAttachmentIds={};
          document.getElementById('savedAttachmentsNote').hidden=!savedAttachmentsAvailable;savedButton.hidden=!hasSavedAttachments;
          msg.textContent=hasSavedAttachments?(portraitRestored?'عُثر على الاستمارة. عُبئت البيانات ورقم الهوية والصورة والمستمسكات. افتح المرفقات من الزر لعرضها وتعديلها.':'عُثر على البيانات والمستمسكات، لكن الصورة الأصلية غير محفوظة. أعد إرفاق صورة الطالب قبل الحفظ.') :pdfError?(`عُبئت بيانات الاستمارة، لكن تعذر تحميل الصورة والمستمسكات: ${pdfError}`):'عُثر على بيانات الاستمارة، ولم توجد صفحات مستمسكات محفوظة في الملف.';
          msg.style.color=hasSavedAttachments||!pdfError?'#0b655d':'#a93630';
        }
      }catch(e){msg.textContent=e.message;msg.style.color='#a93630';}
    };
  }
  async function enterAdminEdit(code) {
    window.emisDraftDisable?.();mode='admin-edit';appCode=code;
    try {
      const r=await api(`admin/student/${encodeURIComponent(code)}`),d=await r.json();if(!r.ok)throw Error(d.error||'تعذر فتح الاستمارة');fill(d.values);const savedPdf=await loadSavedPdf(code);await restoreStudentPortrait(code,'').catch(()=>{});await restoreStudentAttachments(savedPdf).catch(()=>{});
      const note=document.createElement('div');note.className='card';note.style.cssText='margin:0 auto 14px;max-width:1120px;color:#795515';note.textContent=`تعديل إداري للاستمار ة ${code}. لا تحتاج لإعادة رفع المستمسكات.`;document.querySelector('.intro').after(note);
      cloudForm.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();document.getElementById('errorBox').classList.remove('show');const missing=[];for(const el of cloudForm.querySelectorAll('[required]')){if(el.type==='radio'){if(!cloudForm.querySelector(`input[name="${el.name}"]:checked`)&&!missing.some(x=>x.type==='radio'&&x.name===el.name))missing.push(el)}else if(!el.value.trim()||!el.checkValidity())missing.push(el)}if(missing.length){const first=missing[0];first.scrollIntoView({behavior:'smooth',block:'center'});if(first.type!=='radio')first.focus({preventScroll:true});status('أكمل الخانات المطلوبة والمحددة قبل حفظ التعديل.',true);return}buildPrint();showResult();saveButton('حفظ تعديل الأدمن',saveAdmin);status('عدّل الحقول ثم احفظ؛ سيبقى ملف المستمسكات السابق مرفقاً.');},true);
      cloudForm.querySelector('[type="submit"]').textContent='التالي';
      document.getElementById('editBtn').textContent='رجوع للأدمن';
    } catch(e) {alert(e.message);location.href='/admin.html';}
  }
  cloudForm.addEventListener('change',e=>{if(mode==='student-edit'&&savedAttachmentsAvailable&&e.target.matches('input[name="idType"]'))window.emisAttachmentsChanged=true;});
  document.getElementById('attachmentsView').addEventListener('change',e=>{if(mode==='student-edit'&&savedAttachmentsAvailable&&e.target.matches('#studentDocType,#fatherStatus,#fatherDocType,#motherStatus,#motherDocType'))window.emisAttachmentsChanged=true;});
  cloudForm.addEventListener('reset',()=>{mode='new';appCode='';editPhone='';savedAttachmentsAvailable=false;window.emisSavedAttachmentsAvailable=false;window.emisAttachmentsChanged=false;window.emisNewAttachmentIds={};},true);
  addStudentEditBox();
  showStoredCooldown();
  const adminEdit=new URLSearchParams(location.search).get('adminEdit');if(adminEdit)enterAdminEdit(adminEdit.toUpperCase());
  document.getElementById('attachmentsNext')?.addEventListener('click',()=>{
    if(mode==='admin-edit'||document.getElementById('resultView').style.display!=='block')return;
    if(!appCode)appCode=randomCode();document.getElementById('serialNumber').textContent=appCode;
    saveButton('جارٍ حفظ الاستمارة…',saveStudent);saveStudent();
  });
  document.getElementById('editBtn')?.addEventListener('click',()=>{if(mode==='admin-edit')location.href='/admin.html';});
})();
