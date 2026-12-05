const $=id=>document.getElementById(id), api=(path,options={})=>fetch(`/api/${path}`,{credentials:'same-origin',...options});
let students=[],allStudents=[],activeStudentCount=0,current=null,pdfObjectUrl='',studentPhotoObjectUrl='',studentPhotoExtension='jpg',adminView='current';
const readable={firstName:'اسم الطالب',fatherName:'اسم الأب',paternalGrandfather:'اسم والد الأب',paternalGreatGrandfather:'اسم جد الأب',surname:'اللقب',motherName:'اسم الأم',maternalGrandfather:'اسم والد الأم',maternalGreatGrandfather:'اسم جد الأم',year:'سنة التولد',month:'شهر التولد',day:'يوم التولد',idType:'نوع الهوية',idNumber:'رقم الهوية / البطاقة',idIssuer:'جهة الإصدار',idRegister:'السجل',idPage:'الصحيفة',idOtherType:'نوع الوثيقة الأخرى',idCivilNumber:'رقم هوية الأحوال',nationality:'الجنسية',birthCountry:'دولة التولد',birthPlace:'مسقط الرأس',motherTongue:'لغة الأم',marital:'الحالة الاجتماعية',blood:'فئة الدم',religion:'الديانة',phone:'رقم الهاتف',studyLanguage:'لغة الدراسة',special:'الاحتياجات الخاصة',specialOther:'تفاصيل الاحتياج',living:'المستوى المعيشي',welfare:'الرعاية الاجتماعية',grade:'الصف الدراسي',section:'الشعبة',governorate:'المحافظة',city:'المدينة / القرية',district:'الحي',mahalla:'المحلة',alley:'الزقاق',landmark:'أقرب نقطة دالة',studentDocType:'نوع مستمسك الطالب',fatherStatus:'حالة الأب',fatherDocType:'نوع مستمسك الأب',motherStatus:'حالة الأم',motherDocType:'نوع مستمسك الأم'};
function safe(s){return String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function nameOf(s){const v=s.values||{};return [v.firstName,v.fatherName,v.paternalGrandfather,v.surname].filter(Boolean).join(' ')||'طالب بلا اسم'}function nameTripleOf(s){const v=s.values||{};return [v.firstName,v.fatherName,v.paternalGrandfather].filter(Boolean).join(' ')||nameOf(s)}function safeFileName(value){return [...String(value||'طالب بلا اسم')].map(ch=>'/\\:*?"<>|'.includes(ch)||ch.charCodeAt(0)<32?' ':ch).join('').replace(/\s+/g,' ').trim()||'طالب بلا اسم'}function uniqueZipPath(used,name,extension){const base=safeFileName(name);let filename=`${base}.${extension}`,counter=2;while(used.has(filename)){filename=`${base} (${counter++}).${extension}`}used.add(filename);return filename}function photoExtension(blob){return ({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/heic':'heic','image/heif':'heif'}[String(blob.type||'').split(';')[0]]||'jpg')}
function dateOf(s){return new Date(s.createdAt).toLocaleDateString('ar-IQ')}
async function authCheck(){const r=await api('admin/me');return r.ok}
function authglassDeviceId(){let id=localStorage.getItem('emis-authglass-device');if(!id){id=crypto.randomUUID?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,'0')).join('');localStorage.setItem('emis-authglass-device',id)}return id}
async function load(){const q=$('search').value.trim();const r=await api(`admin/students?q=${encodeURIComponent(q)}`);const d=await r.json();if(!r.ok)throw Error(d.error||'تعذر تحميل القائمة');students=d.students||[];activeStudentCount=Number(d.activeCount??students.length);render()}
async function loadAll(){const q=$('allSearch').value.trim(),r=await api(`admin/students?view=all&q=${encodeURIComponent(q)}`),d=await r.json();if(!r.ok)throw Error(d.error||'تعذر تحميل سجل الطلاب');allStudents=d.students||[];$('totalApplicants').textContent=`العدد الكلي: ${Number(d.totalCount||0)}`;renderAll()}
function renderAll(){const body=$('allStudents');body.replaceChildren();$('allEmpty').classList.toggle('hidden',allStudents.length>0);const rows=[...allStudents];if($('allSort').value==='alpha')rows.sort((a,b)=>nameOf(a).localeCompare(nameOf(b),'ar',{sensitivity:'base'}));else rows.sort((a,b)=>new Date(b.updatedAt||b.createdAt)-new Date(a.updatedAt||a.createdAt));for(const s of rows){const status=s.hasFiles?'الملفات موجودة':'مؤرشفة • المرفقات محذوفة',last=s.editCount?new Date(s.updatedAt).toLocaleString('ar-IQ'):'—',tr=document.createElement('tr');tr.innerHTML=`<td>${safe(nameOf(s))}</td><td>${safe(s.code)}</td><td>${safe(dateOf(s))}</td><td>${safe(last)}</td><td><span class="badge ${s.hasFiles?'':'edited'}">${status}</span></td>`;body.appendChild(tr)}}
async function showAdminView(view){adminView=view;const all=view==='all';$('currentStudentsView').classList.toggle('hidden',all);$('allStudentsView').classList.toggle('hidden',!all);$('tabCurrent').className=all?'soft':'primary';$('tabAll').className=all?'primary':'soft';if(all)await loadAll();else await load()}
function render(){ $('count').textContent=`${students.length} طالب`;const body=$('students');body.replaceChildren();$('empty').classList.toggle('hidden',students.length>0);for(const s of students){const tr=document.createElement('tr'),edited=s.restoredFromArchive?'من دفعة سابقة • حدّث الطالب':s.editedBy==='admin'?'عدّل الأدمن':s.editedBy==='student'?'عدّل الطالب':'لم تُعدّل';const badge=s.editCount?'<span class="badge edited">'+edited+'</span>':'<span class="badge">جديدة</span>';tr.innerHTML=`<td>${safe(nameOf(s))}</td><td>${safe(s.code)}</td><td>${safe(dateOf(s))}</td><td>${safe(s.editCount?new Date(s.updatedAt).toLocaleString('ar-IQ'):'—')}</td><td>${badge}</td><td><div class="actions"><button class="soft" data-action="open" data-code="${safe(s.code)}">فتح الاستمارة</button><button class="primary" data-action="pdf" data-code="${safe(s.code)}">تنزيل PDF</button><button class="danger" data-action="delete" data-code="${safe(s.code)}">أرشفة الطالب</button></div></td>`;body.appendChild(tr)}}
async function getPdf(code){const r=await api(`admin/pdf/${encodeURIComponent(code)}`);if(!r.ok){const d=await r.json().catch(()=>({}));throw Error(d.error||'تعذر تنزيل PDF')}return await r.blob()}
async function normalizePortraitCrop(blob){
 const url=URL.createObjectURL(blob);
 try{
  const image=await new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('تعذر فتح الصورة المحفوظة.'));img.src=url});
  const targetRatio=4/5,ratio=image.naturalWidth/image.naturalHeight;
  if(Math.abs(ratio-targetRatio)<.005)return blob;
  let sx=0,sy=0,sw=image.naturalWidth,sh=image.naturalHeight;
  if(ratio>targetRatio){sw=Math.round(sh*targetRatio);sx=Math.round((image.naturalWidth-sw)/2)}
  else{sh=Math.round(sw/targetRatio);sy=Math.round((image.naturalHeight-sh)/2)}
  const scale=Math.min(1,3000/Math.max(sw,sh)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(sw*scale));canvas.height=Math.max(1,Math.round(sh*scale));
  canvas.getContext('2d').drawImage(image,sx,sy,sw,sh,0,0,canvas.width,canvas.height);
  for(const quality of [.94,.90,.86,.82]){const cropped=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));if(cropped&&cropped.size<=1024*1024)return cropped}
  return await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.78));
 }finally{URL.revokeObjectURL(url)}
}
async function showAttachmentPages(blob,student){
 const box=$('attachmentPages');box.replaceChildren();
 if(!window.pdfjsLib)throw Error('تعذر تحميل عارض PDF. حدّث الصفحة ثم أعد المحاولة.');
 pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
 const pdf=await pdfjsLib.getDocument({data:await blob.arrayBuffer()}).promise;
 if(!pdf.numPages)throw Error('ملف PDF لا يحتوي صفحات.');
 const values=student.values||{},pageW=2480,pageH=3508,ppm=pageW/210,margin=10*ppm,gap=3*ppm,cardW=87*ppm,bottom=pageH-margin;
 try{
  const response=await api(`admin/photo/${encodeURIComponent(student.code)}`);
  if(response.ok&&current===student){
   const blob=await normalizePortraitCrop(await response.blob());
   if(studentPhotoObjectUrl)URL.revokeObjectURL(studentPhotoObjectUrl);
   studentPhotoObjectUrl=URL.createObjectURL(blob);
   studentPhotoExtension=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/heic':'heic','image/heif':'heif'}[blob.type.split(';')[0]]||'img');
   $('detailPhoto').src=studentPhotoObjectUrl;$('detailPhoto').hidden=false;$('detailPhotoEmpty').hidden=true;$('downloadStudentPhoto').hidden=false;
  }
 }catch{}
 const people=[{key:'student',title:'الطالب',type:values.idType==='national'?'national':values.idType==='other'?(values.studentDocType||'old'):'old',alive:true}];
 if(values.fatherStatus!=='deceased')people.push({key:'father',title:'الأب',type:values.fatherDocType==='old'?'old':'national',alive:true});
 if(values.motherStatus!=='deceased')people.push({key:'mother',title:'الأم',type:values.motherDocType==='old'?'old':'national',alive:true});
 const pageCache=new Map();
 async function getPageCanvas(pageNumber){
  if(pageCache.has(pageNumber))return pageCache.get(pageNumber);
  if(pageNumber>pdf.numPages)throw Error('بعض صور المستمسكات غير موجودة في ملف الطالب.');
  const page=await pdf.getPage(pageNumber),viewport=page.getViewport({scale:2.4}),canvas=document.createElement('canvas');
  canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
  await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
  pageCache.set(pageNumber,canvas);return canvas;
 }
 async function addCardPreview(pageNumber,x,y,width,height,title,kind='identity'){
  if(current!==student)return;
  const pageCanvas=await getPageCanvas(pageNumber);
  if(current!==student)return;
  const sx=pageCanvas.width/pageW,sy=pageCanvas.height/pageH,bleed=.9*ppm,crop=document.createElement('canvas'),cropX=x-bleed,cropY=y-bleed,cropW=width+2*bleed,cropH=height+2*bleed;
  crop.width=Math.max(1,Math.round(cropW*sx));crop.height=Math.max(1,Math.round(cropH*sy));
  crop.getContext('2d').drawImage(pageCanvas,cropX*sx,cropY*sy,cropW*sx,cropH*sy,0,0,crop.width,crop.height);
  const figure=document.createElement('figure'),image=document.createElement('img'),caption=document.createElement('figcaption');
  figure.className='attachment-page';figure.dataset.kind=kind;image.src=crop.toDataURL('image/jpeg',.94);image.alt=title;
  caption.textContent=title;figure.append(image,caption);box.appendChild(figure);
 }
 let pageNumber=2,y=margin;
 for(const person of people){
  const cardH=(person.type==='national'?56:100)*ppm;
  if(y+cardH>bottom){pageNumber++;y=margin}
  const left=(pageW-(cardW*2+gap))/2;
  const size=person.type==='national'?'8.7 × 5.6 سم':'8.7 × 10 سم';
  await addCardPreview(pageNumber,left+cardW+gap,y,cardW,cardH,`هوية ${person.title} - الوجه (${size})`);
  await addCardPreview(pageNumber,left,y,cardW,cardH,`هوية ${person.title} - الظهر (${size})`);
  y+=cardH+5*ppm;
 }
 let deathPage=pageNumber+1;
 for(const [who,key] of [['الأب','fatherStatus'],['الأم','motherStatus']]){
  if(values[key]==='deceased'){
   if(current!==student)return;
   const canvas=await getPageCanvas(deathPage++),figure=document.createElement('figure'),image=document.createElement('img'),caption=document.createElement('figcaption');
   figure.className='attachment-page';figure.dataset.kind='certificate';image.src=canvas.toDataURL('image/jpeg',.94);image.alt=`شهادة وفاة ${who}`;
   caption.textContent=`شهادة وفاة ${who} (A4)`;figure.append(image,caption);box.appendChild(figure);
  }
 }
 pageCache.clear();
 if(!box.children.length)box.innerHTML='<div class="attachment-empty">لا توجد مستمسكات محفوظة.</div>';
}
function download(blob,name){const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
async function showDetails(s){current=s;if(studentPhotoObjectUrl){URL.revokeObjectURL(studentPhotoObjectUrl);studentPhotoObjectUrl=''}$('detailTitle').textContent=nameOf(s);$('detailMeta').textContent=`رقم الاستمارة: ${s.code} • آخر تعديل: ${s.editCount?new Date(s.updatedAt).toLocaleString('ar-IQ'):'لا يوجد'} • بواسطة: ${s.editedBy==='admin'?'الأدمن':s.editedBy==='student'?'الطالب':'لم تعدّل'}`;const box=$('detailFields');box.replaceChildren();for(const [key,value] of Object.entries(s.values||{})){if(value===''||value===null||value===undefined||key.startsWith('idPhoto')||key.startsWith('__'))continue;const label=s.labels?.[key]||readable[key]||key;const div=document.createElement('div');div.className='field';div.innerHTML=`<b>${safe(label)}</b><span>${safe(Array.isArray(value)?value.join('، '):value)}</span>`;box.appendChild(div)}$('detailPhoto').hidden=true;$('detailPhotoEmpty').hidden=false;$('downloadStudentPhoto').hidden=true;$('details').classList.add('open');$('attachmentPages').innerHTML='<div class="attachment-empty">جارٍ تحميل المستمسكات…</div>';try{const blob=await getPdf(s.code);if(current===s)await showAttachmentPages(blob,s)}catch(e){if(current===s){$('attachmentPages').innerHTML=`<div class="attachment-empty">${safe(e.message)}</div>`;$('detailMeta').textContent+=' • '+e.message}}}
function formatStorageBytes(bytes){const value=Number(bytes||0);if(value>=1e9)return (value/1e9).toFixed(2)+' GB';if(value>=1e6)return (value/1e6).toFixed(1)+' MB';return Math.round(value/1e3)+' KB'}async function updateStorageStatus(){try{const r=await api('admin/storage-status');const d=await r.json();if(r.ok&&d.configured&&Number.isFinite(d.usedBytes)){$('storageStatus').textContent=`التخزين ${d.bucket}: ${formatStorageBytes(d.usedBytes)} / ${formatStorageBytes(d.limitBytes)} • إيقاف عند ${formatStorageBytes(d.stopBytes)} (${d.percent}%)`;if(d.paused)await updateSubmissionStatus()}else $('storageStatus').textContent=d.configured?'تعذر قياس مساحة Supabase':'إعداد تخزين Supabase ناقص'}catch{$('storageStatus').textContent='تعذر التحقق من مساحة التخزين'}}
let submissionsPaused=false;
async function updateSubmissionStatus(){const r=await api('admin/submission-status'),d=await r.json();if(!r.ok)throw Error(d.error||'تعذر قراءة حالة التقديم');submissionsPaused=!!d.paused;$('submissionState').textContent=submissionsPaused?'التقديم متوقف مؤقتًا':'التقديم مفتوح';$('toggleSubmissions').textContent=submissionsPaused?'إعادة فتح التقديم':'إيقاف استقبال الطلبات';$('toggleSubmissions').className=submissionsPaused?'primary':'danger';$('clearStudents').disabled=!submissionsPaused||activeStudentCount===0}
async function start(){ $('loginCard').classList.add('hidden');$('panel').classList.remove('hidden');$('logout').classList.remove('hidden');await load();await updateStorageStatus();await updateSubmissionStatus() }
$('loginForm').addEventListener('submit',async e=>{e.preventDefault();$('loginError').textContent='';const btn=e.submitter;btn.disabled=true;try{const r=await api('admin/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:$('username').value.trim(),password:$('password').value,hwid:authglassDeviceId()})});const d=await r.json();if(!r.ok)throw Error(d.error||'تعذر تسجيل الدخول');$('password').value='';await start()}catch(err){$('loginError').textContent=err.message}finally{btn.disabled=false}});


$('logout').addEventListener('click',async()=>{await api('admin/logout',{method:'POST'});location.reload()});
$('refresh').addEventListener('click',async()=>{try{$('pageError').textContent='';await load();await updateStorageStatus();await updateSubmissionStatus()}catch(e){$('pageError').textContent=e.message}});
$('toggleSubmissions').addEventListener('click',async e=>{const button=e.currentTarget;button.disabled=true;try{const next=!submissionsPaused,r=await api('admin/submission-status',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({paused:next})}),d=await r.json();if(!r.ok)throw Error(d.error||'تعذر تغيير حالة التقديم');$('pageError').textContent=next?'تم إيقاف استقبال الطلبات الجديدة.':'تم فتح التقديم للطلاب من جديد.';await updateSubmissionStatus()}catch(error){$('pageError').textContent=error.message}finally{button.disabled=false}});
$('clearStudents').addEventListener('click',async e=>{const button=e.currentTarget;if(!submissionsPaused){$('pageError').textContent='أوقف استقبال التقديم أولاً.';return}if(!activeStudentCount){$('pageError').textContent='لا توجد استمارات حالية لأرشفتها.';return}if(!confirm(`تأكد من تنزيل ملفات PDF وExcel وZIP صور الطلاب أولاً. سيحفظ الموقع بيانات ${activeStudentCount} طالبًا في الأرشيف النصي، ويحذف ملفات PDF والصور من التخزين. يقدر الطالب لاحقًا يستعيد استمارته برقمها بعد إعادة رفع الصورة والمستمسكات. تريد المتابعة؟`))return;button.disabled=true;$('pageError').textContent='جارٍ حذف ملفات الدفعة وتفريغ التخزين…';try{const r=await api('admin/delete-all',{method:'DELETE'}),d=await r.json();if(!r.ok)throw Error(d.error||'تعذر حذف الدفعة');await load();await updateStorageStatus();await updateSubmissionStatus();if(adminView==='all')await loadAll();$('pageError').textContent=`تمت أرشفة بيانات ${d.archived} طالبًا وحذف ملفات PDF والصور لتفريغ التخزين. التقديم ما زال متوقفًا؛ افتحه يدويًا عند جاهزية الدفعة التالية.`}catch(error){$('pageError').textContent=error.message}finally{button.disabled=!submissionsPaused||activeStudentCount===0}});
$('tabCurrent').addEventListener('click',()=>showAdminView('current').catch(e=>$('pageError').textContent=e.message));$('tabAll').addEventListener('click',()=>showAdminView('all').catch(e=>$('pageError').textContent=e.message));
let searchTimer;$('search').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>load().catch(e=>$('pageError').textContent=e.message),250)});let allSearchTimer;$('allSearch').addEventListener('input',()=>{clearTimeout(allSearchTimer);allSearchTimer=setTimeout(()=>loadAll().catch(e=>$('pageError').textContent=e.message),250)});$('allSort').addEventListener('change',renderAll);$('refreshAll').addEventListener('click',()=>loadAll().catch(e=>$('pageError').textContent=e.message));
async function deleteStudentRecord(student){if(!student||!confirm(`تأكيد أرشفة استمارة ${nameOf(student)} ورقمها ${student.code}؟ تبقى بيانات الطالب محفوظة، وتُحذف ملفات PDF والصورة والمرفقات من التخزين. يستطيع الطالب استعادتها برقم الاستمارة.`))return false;const r=await api(`admin/delete/${encodeURIComponent(student.code)}`,{method:'DELETE'}),d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'تعذر حذف الطالب');if(current?.code===student.code){$('details').classList.remove('open');current=null}$('pageError').textContent='تمت أرشفة الاستمارة وحذف ملفاتها من التخزين.';await load();await updateStorageStatus();await updateSubmissionStatus();if(adminView==='all')await loadAll();return true}
$('students').addEventListener('click',async e=>{const b=e.target.closest('button[data-action]');if(!b)return;const code=b.dataset.code,student=students.find(x=>x.code===code);try{if(b.dataset.action==='open')showDetails(student);else if(b.dataset.action==='delete'){b.disabled=true;await deleteStudentRecord(student)}else{b.disabled=true;download(await getPdf(code),`${safeFileName(nameTripleOf(student))}.pdf`)}}catch(err){$('pageError').textContent=err.message}finally{b.disabled=false}});
$('detailDelete').addEventListener('click',async()=>{try{if(current)await deleteStudentRecord(current)}catch(e){$('detailMeta').textContent=e.message}});

$('detailPdf').addEventListener('click',async()=>{if(!current)return;try{download(await getPdf(current.code),`${safeFileName(nameTripleOf(current))}.pdf`)}catch(e){$('detailMeta').textContent=e.message}});
$('downloadStudentPhoto').addEventListener('click',()=>{if(!current||!studentPhotoObjectUrl)return;const a=document.createElement('a');a.href=studentPhotoObjectUrl;a.download=`${safeFileName(nameTripleOf(current))}.${studentPhotoExtension}`;document.body.append(a);a.click();a.remove()});
let zoomValue=100;
const zoomStage=document.querySelector('.zoom-stage'),zoomImage=$('zoomImage');
function setZoom(value){zoomValue=Math.max(50,Math.min(300,Math.round(value/10)*10));$('zoomRange').value=String(zoomValue);$('zoomPercent').textContent=`${zoomValue}%`;zoomImage.style.width=`${zoomValue}%`;if(zoomValue<=100){zoomStage.scrollLeft=0;zoomStage.scrollTop=0}}
function openAttachmentZoom(image){zoomImage.src=image.src;zoomImage.draggable=false;$('zoomTitle').textContent=image.closest('figure')?.querySelector('figcaption')?.textContent||image.alt||'عرض المستمسك';zoomStage.scrollLeft=0;zoomStage.scrollTop=0;setZoom(100);$('attachmentZoom').classList.add('open')}
zoomStage.addEventListener('wheel',e=>{if(!$('attachmentZoom').classList.contains('open'))return;e.preventDefault();const oldRect=zoomImage.getBoundingClientRect(),stageRect=zoomStage.getBoundingClientRect();if(!oldRect.width||!oldRect.height)return;const px=e.clientX-stageRect.left,py=e.clientY-stageRect.top,fx=Math.max(0,Math.min(1,(e.clientX-oldRect.left)/oldRect.width)),fy=Math.max(0,Math.min(1,(e.clientY-oldRect.top)/oldRect.height)),next=zoomValue+(e.deltaY<0?10:-10);if(next===zoomValue)return;setZoom(next);requestAnimationFrame(()=>{const imageRect=zoomImage.getBoundingClientRect(),rect=zoomStage.getBoundingClientRect(),contentLeft=imageRect.left-rect.left+zoomStage.scrollLeft,contentTop=imageRect.top-rect.top+zoomStage.scrollTop;zoomStage.scrollLeft=contentLeft+fx*imageRect.width-px;zoomStage.scrollTop=contentTop+fy*imageRect.height-py})},{passive:false});
let panStart=null;
zoomStage.addEventListener('pointerdown',e=>{if(e.pointerType!=='mouse'||e.button!==0||e.target!==zoomImage)return;panStart={x:e.clientX,y:e.clientY,left:zoomStage.scrollLeft,top:zoomStage.scrollTop};zoomStage.classList.add('dragging');zoomStage.setPointerCapture(e.pointerId);e.preventDefault()});
zoomStage.addEventListener('pointermove',e=>{if(!panStart)return;zoomStage.scrollLeft=panStart.left-(e.clientX-panStart.x);zoomStage.scrollTop=panStart.top-(e.clientY-panStart.y)});
function endPan(){panStart=null;zoomStage.classList.remove('dragging')}
zoomStage.addEventListener('pointerup',endPan);zoomStage.addEventListener('pointercancel',endPan);

$('attachmentPages').addEventListener('click',e=>{const image=e.target.closest('.attachment-page img');if(image)openAttachmentZoom(image)});
$('zoomRange').addEventListener('input',e=>setZoom(Number(e.target.value)));
$('zoomIn').addEventListener('click',()=>setZoom(zoomValue+20));$('zoomOut').addEventListener('click',()=>setZoom(zoomValue-20));$('zoomReset').addEventListener('click',()=>setZoom(100));
$('zoomClose').addEventListener('click',()=>$('attachmentZoom').classList.remove('open'));
$('attachmentZoom').addEventListener('click',e=>{if(e.target===$('attachmentZoom'))$('attachmentZoom').classList.remove('open')});
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('attachmentZoom').classList.remove('open')});
$('detailEdit').addEventListener('click',()=>{if(current)location.href=`/?adminEdit=${encodeURIComponent(current.code)}`});
$('closeDetails').addEventListener('click',()=>$('details').classList.remove('open'));$('details').addEventListener('click',e=>{if(e.target===$('details'))$('details').classList.remove('open')});
$('exportZip').addEventListener('click',async e=>{const btn=e.currentTarget;if(!students.length){$('pageError').textContent='لا توجد استمارات لتنزيلها.';return}if(!window.JSZip){$('pageError').textContent='تعذر تحميل أداة ZIP. تحقق من الاتصال ثم أعد المحاولة.';return}btn.disabled=true;$('pageError').textContent='جارٍ تجهيز ملفات الطلاب…';try{const zip=new JSZip(),used=new Set();for(let i=0;i<students.length;i++){const s=students[i],blob=await getPdf(s.code),path=uniqueZipPath(used,nameTripleOf(s),'pdf');zip.file(path,blob);$('pageError').textContent=`تم تجهيز PDF ${i+1} من ${students.length}`}const result=await zip.generateAsync({type:'blob'});download(result,'استمارات-الطلاب.zip');$('pageError').textContent='اكتمل تنزيل ملفات PDF بأسماء الطلاب الثلاثية.'}catch(err){$('pageError').textContent=err.message}finally{btn.disabled=false}});
$('exportPhotosZip').addEventListener('click',async e=>{const btn=e.currentTarget;if(!students.length){$('pageError').textContent='لا توجد صور طلاب لتنزيلها.';return}if(!window.JSZip){$('pageError').textContent='تعذر تحميل أداة ZIP. تحقق من الاتصال ثم أعد المحاولة.';return}btn.disabled=true;$('pageError').textContent='جارٍ تنزيل صور الطلاب الأصلية…';try{const zip=new JSZip(),used=new Set();for(let i=0;i<students.length;i++){const s=students[i],r=await api(`admin/photo/${encodeURIComponent(s.code)}`);if(!r.ok){const d=await r.json().catch(()=>({}));throw Error(d.error||`تعذر تنزيل صورة ${nameOf(s)}`)}const blob=await r.blob(),path=uniqueZipPath(used,nameTripleOf(s),photoExtension(blob));zip.file(path,blob);$('pageError').textContent=`تم تجهيز صورة ${i+1} من ${students.length}`}const result=await zip.generateAsync({type:'blob'});download(result,'صور-الطلاب.zip');$('pageError').textContent='اكتمل تنزيل الصور الأصلية بأسمائها الثلاثية.'}catch(err){$('pageError').textContent=err.message}finally{btn.disabled=false}});
$('exportExcel').addEventListener('click',()=>{if(!window.XLSX){$('pageError').textContent='تعذر تحميل أداة Excel. تحقق من الاتصال ثم أعد المحاولة.';return}const rows=students.map(s=>{const row={'رمز الاستمارة':s.code,'اسم الطالب الرباعي':nameOf(s),'تاريخ التقديم':new Date(s.createdAt).toLocaleString('ar-IQ'),'آخر تعديل':s.editCount?new Date(s.updatedAt).toLocaleString('ar-IQ'):'','جهة آخر تعديل':s.editedBy==='admin'?'الأدمن':s.editedBy==='student'?'الطالب':''};for(const [key,val] of Object.entries(s.values||{})){if(['firstName','fatherName','paternalGrandfather','surname'].includes(key)||key.startsWith('__'))continue;row[s.labels?.[key]||readable[key]||key]=Array.isArray(val)?val.join('، '):val}return row});const ws=XLSX.utils.json_to_sheet(rows);ws['!cols']=Object.keys(rows[0]||{}).map(()=>({wch:22}));const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'الطلاب');XLSX.writeFile(wb,'بيانات-طلاب-EMIS.xlsx')});
authCheck().then(ok=>ok&&start()).catch(()=>{});
