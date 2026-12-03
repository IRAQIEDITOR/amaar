(() => {
  const cloudForm = document.getElementById('emisForm');
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let mode = 'new', appCode = '', busy = false, savedAttachmentsAvailable = false;
  window.emisSavedAttachmentsAvailable=false;
  const api = (path, options={}) => fetch(`/api/${path}`, { credentials:'same-origin', ...options });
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
    for(const el of controls)el.dispatchEvent(new Event('change',{bubbles:true}));
    const birthYear=document.getElementById('birthYear'),birthMonth=document.getElementById('birthMonth'),birthDay=document.getElementById('birthDay');
    if(birthYear&&birthMonth&&birthDay&&(normalized.birthYear||normalized.birthMonth||normalized.birthDay)){
      if(normalized.birthYear)birthYear.value=String(normalized.birthYear);
      if(normalized.birthMonth)birthMonth.value=String(normalized.birthMonth);
      birthYear.dispatchEvent(new Event('change',{bubbles:true}));birthMonth.dispatchEvent(new Event('change',{bubbles:true}));
      if(normalized.birthDay){const dayNumber=parseInt(String(normalized.birthDay).replace(/[^0-9]/g,''),10);if(Number.isFinite(dayNumber))birthDay.value=String(dayNumber);}
    }
  }
  async function restoreStudentPortrait(code) {
    if(!window.pdfjsLib || typeof photoData==='undefined')return;
    const response=await api(`admin/pdf/${encodeURIComponent(code)}`);if(!response.ok)return;
    const buffer=await response.arrayBuffer();pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    const pdf=await pdfjsLib.getDocument({data:buffer}).promise,page=await pdf.getPage(1),viewport=page.getViewport({scale:2});
    const canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
    await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
    const sx=canvas.width/794,sy=canvas.height/1123,portrait=document.createElement('canvas');portrait.width=220;portrait.height=268;
    portrait.getContext('2d').drawImage(canvas,45*sx,38*sy,110*sx,134*sy,0,0,portrait.width,portrait.height);
    photoData=portrait.toDataURL('image/jpeg',.92);
    const preview=document.getElementById('photoPreview');if(preview)preview.innerHTML=`<img alt="صورة الطالب" src="${photoData}" style="width:100%;height:100%;object-fit:cover">`;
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
    const data=new FormData();data.append('payload',JSON.stringify(payload));data.append('pdf',pdf,'application.pdf');
    const r=await api(path,{method:'POST',body:data}),d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'تعذر الحفظ');return d;
  }
  async function saveStudent() {
    if(busy)return;busy=true;const button=document.getElementById('cloudSaveButton');if(button)button.disabled=true;
    try {
      const keepAttachments=mode==='student-edit'&&savedAttachmentsAvailable&&!Object.values(attachmentData).some(Boolean);const pdf=await renderPdf(keepAttachments),data=await postPdf('student/save',{code:appCode,mode:mode==='student-edit'?'edit':'create',keepAttachments,...serialize()},pdf);
      mode='student-edit';appCode=data.code;document.getElementById('serialNumber').textContent=appCode;
      status(`تم الحفظ. رمز الاستمارة ${appCode}؛ احتفظ به إذا احتجت التعديل لاحقاً.`);saveButton('حفظ التعديلات',saveStudent);
    } catch(e) {status(`${e.message} اضغط إعادة المحاولة لحفظها.`,true);saveButton('إعادة المحاولة',saveStudent);}
    finally {busy=false;if(button)button.disabled=false;}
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
    box.innerHTML='<div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap"><strong style="color:#084e49">تعديل استمارة سابقة</strong><button id="showEditSearch" type="button" class="btn secondary">بحث برمز الاستمارة</button><div id="editSearchBox" hidden style="display:flex;gap:7px;flex:1;min-width:220px"><input id="editCode" maxlength="7" placeholder="رمز من 7 أحرف وأرقام" autocomplete="off" style="height:40px;border:1px solid #cbd9d6;border-radius:8px;padding:6px 10px;font:inherit;min-width:0;flex:1"><button id="findEdit" type="button" class="btn primary">بحث</button></div></div><p id="editMessage" style="margin:5px 0 0;font-size:12px;color:#687776"></p>';
    intro.after(box);
    box.querySelector('#showEditSearch').onclick=()=>{box.querySelector('#editSearchBox').hidden=false;box.querySelector('#editCode').focus();};
    box.querySelector('#findEdit').onclick=async()=>{
      const code=box.querySelector('#editCode').value.replace(/[\s-]/g,'').toUpperCase(),msg=box.querySelector('#editMessage');
      if(!/^[A-Z0-9]{7}$/.test(code)){msg.textContent='الرمز يتكون من سبعة أحرف وأرقام.';msg.style.color='#a93630';return;}
      msg.textContent='جارٍ البحث…';
      try{const r=await api(`student/${code}`),d=await r.json();if(!r.ok)throw Error(d.error||'رمز الاستمارة غير صحيح');appCode=code;mode='student-edit';fill(d.values);savedAttachmentsAvailable=true;window.emisSavedAttachmentsAvailable=true;document.getElementById('savedAttachmentsNote').hidden=false;msg.textContent='عُثر على الاستمارة وظهرت بياناتها. المستمسكات السابقة تبقى محفوظة عند تعديل البيانات، لكن صورها لا تظهر هنا حالياً.';msg.style.color='#0b655d';}
      catch(e){msg.textContent=e.message;msg.style.color='#a93630';}
    };
  }
  async function enterAdminEdit(code) {
    mode='admin-edit';appCode=code;
    try {
      const r=await api(`admin/student/${encodeURIComponent(code)}`),d=await r.json();if(!r.ok)throw Error(d.error||'تعذر فتح الاستمارة');fill(d.values);await restoreStudentPortrait(code).catch(()=>{});
      const note=document.createElement('div');note.className='card';note.style.cssText='margin:0 auto 14px;max-width:1120px;color:#795515';note.textContent=`تعديل إداري للاستمار ة ${code}. لا تحتاج لإعادة رفع المستمسكات.`;document.querySelector('.intro').after(note);
      cloudForm.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();document.getElementById('errorBox').classList.remove('show');const missing=[];for(const el of cloudForm.querySelectorAll('[required]')){if(el.type==='radio'){if(!cloudForm.querySelector(`input[name="${el.name}"]:checked`)&&!missing.some(x=>x.type==='radio'&&x.name===el.name))missing.push(el)}else if(!el.value.trim()||!el.checkValidity())missing.push(el)}if(missing.length){const first=missing[0];first.scrollIntoView({behavior:'smooth',block:'center'});if(first.type!=='radio')first.focus({preventScroll:true});status('أكمل الخانات المطلوبة والمحددة قبل حفظ التعديل.',true);return}buildPrint();showResult();saveButton('حفظ تعديل الأدمن',saveAdmin);status('عدّل الحقول ثم احفظ؛ سيبقى ملف المستمسكات السابق مرفقاً.');},true);
      cloudForm.querySelector('[type="submit"]').textContent='التالي';
      document.getElementById('editBtn').textContent='رجوع للأدمن';
    } catch(e) {alert(e.message);location.href='/admin.html';}
  }
  cloudForm.addEventListener('reset',()=>{mode='new';appCode='';savedAttachmentsAvailable=false;window.emisSavedAttachmentsAvailable=false;},true);
  addStudentEditBox();
  const adminEdit=new URLSearchParams(location.search).get('adminEdit');if(adminEdit)enterAdminEdit(adminEdit.toUpperCase());
  document.getElementById('attachmentsNext')?.addEventListener('click',()=>{
    if(mode==='admin-edit'||document.getElementById('resultView').style.display!=='block')return;
    if(!appCode)appCode=randomCode();document.getElementById('serialNumber').textContent=appCode;
    saveButton('جارٍ حفظ الاستمارة…',saveStudent);saveStudent();
  });
  document.getElementById('editBtn')?.addEventListener('click',()=>{if(mode==='admin-edit')location.href='/admin.html';});
})();
