/* SANKALP CBT into LMS learning hub. Uses the existing authenticated Supabase session and RLS. */
(function(){
  const style = document.createElement('style');
  style.textContent = `
  .lms-shell{display:grid;gap:16px}.lms-hero{padding:22px;border-radius:16px;background:linear-gradient(120deg,#40117d,#673aa0);color:#fff}.lms-hero h2{margin:5px 0 8px;color:#fff}.lms-hero p{margin:0;color:#f5f2fa;max-width:760px;line-height:1.55}.lms-course-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(245px,1fr));gap:14px}.lms-course-card,.lms-lesson-card{background:#fff;border:1px solid #e3dced;border-radius:14px;padding:16px;box-shadow:0 5px 18px #173c680d}.lms-course-card h3,.lms-lesson-card h3{margin:7px 0;color:#40117d}.lms-tag{display:inline-block;padding:4px 9px;border-radius:99px;background:#f0e9fa;color:#40117d;font-size:11px;font-weight:800}.lms-muted{color:#69788b;font-size:12px;line-height:1.5}.lms-progress{height:8px;background:#e9eef5;border-radius:99px;overflow:hidden;margin:10px 0}.lms-progress span{display:block;height:100%;background:#2d8a63}.lms-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.lms-actions button,.lms-actions a{min-height:40px}.lms-staff-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.lms-staff-form label{display:grid;gap:5px;font-size:12px;font-weight:700;color:#34465c}.lms-staff-form input,.lms-staff-form select,.lms-staff-form textarea{width:100%;padding:11px;border:1px solid #cbd7e5;border-radius:9px;font:inherit;background:#fff;color:#26364c}.lms-staff-form .wide{grid-column:1/-1}.lms-lesson-list{display:grid;gap:10px;margin-top:14px}.lms-lesson-row{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:12px;border:1px solid #e3eaf2;border-radius:11px}.lms-lesson-view{padding:18px;background:#f7f9fc;border-radius:12px;margin-top:14px;line-height:1.7;white-space:pre-wrap}.lms-empty{padding:20px;border:1px dashed #bdcbdc;border-radius:12px;color:#68798d;text-align:center}.lms-nav-added{border-left:3px solid #e4b64f!important}
  .lms-catalog-tools{display:flex;align-items:end;gap:12px;flex-wrap:wrap;background:#fff;border:1px solid #e3dced;border-radius:14px;padding:16px}.lms-catalog-tools h3{flex-basis:100%;margin:0;color:#40117d}.lms-catalog-tools label{display:grid;gap:5px;flex:1;min-width:150px;font-size:13px;font-weight:700}.lms-catalog-tools input,.lms-catalog-tools select{width:100%;padding:10px;border:1px solid #d7c9e5;border-radius:8px;background:white;color:#24113f}.lms-catalog-tools p{flex-basis:100%;margin:0}.lms-course-card[hidden]{display:none!important}.lms-course-card{border-top:5px solid #6933a0}.lms-course-card h3{font-size:20px}.lms-course-card .lms-progress span{background:#6933a0}.lms-lesson-view{overflow-wrap:anywhere}.lms-lesson-row{background:white}
  @media(max-width:640px){.lms-staff-form{grid-template-columns:1fr}.lms-staff-form .wide{grid-column:auto}.lms-lesson-row{align-items:flex-start;flex-direction:column}}
  `;
  document.head.appendChild(style);
  const escL = s => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let selectedCourse=null, courseCache=[], hubInstalled=false;
  function addHub(){
    if(hubInstalled)return;
    const root=document.getElementById('dash-content');
    const nav=root?.querySelector('.samagam-nav');
    const pages=root?.querySelector('.samagam-pages');
    if(!root) return;
    let page=root.querySelector('.samagam-page[data-page="lms"]');
    let button=nav?.querySelector('button[data-page="lms"]');
    if(!page){
      page=document.createElement('section');
      page.className='samagam-page';
      page.dataset.page='lms';
      if(pages) pages.appendChild(page);
      else {page.classList.add('data-card');root.appendChild(page);}
    }
    page.innerHTML='<div class="samagam-page-heading"><span class="eyebrow">SANKALP CBT INTO LMS PORTAL · LEARN BY DOING</span><h2>Learning Management System</h2><p class="muted">Learning resources and CBT examinations in one integrated portal.</p></div><div id="lms-content" class="lms-shell"><p class="muted">Loading learning courses…</p></div>';
    if(nav){
      if(!button){button=document.createElement('button');button.type='button';button.dataset.page='lms';button.className='lms-nav-added';nav.appendChild(button);}
      button.innerHTML='<span class="nav-icon">📚</span><span>Learning &amp; CBT</span><span class="nav-chevron">›</span>';
      if(!button.dataset.lmsWired){
        button.dataset.lmsWired='yes';
        button.addEventListener('click',()=>{pages?.querySelectorAll('.samagam-page').forEach(p=>p.classList.toggle('active',p===page));nav.querySelectorAll('button').forEach(x=>x.classList.toggle('active',x===button));loadCourses();});
      }
    }
    hubInstalled=true;
    loadCourses();
  }
  async function loadCourses(){
    const target=document.getElementById('lms-content'); if(!target || !window.db && typeof db==='undefined')return;
    target.innerHTML='<p class="muted">Loading courses…</p>';
    const {data:courses,error}=await db.from('lms_courses').select('*').order('created_at',{ascending:false});
    if(error){target.innerHTML='<div class="lms-empty">Learning area is not ready: '+escL(error.message)+'</div>';return;}
    courseCache=courses||[];
    const staff=['admin','examiner'].includes(currentRole);
    let lessons=[],progress=[];
    if(courseCache.length){
      const ids=courseCache.map(c=>c.id);
      const lr=await db.from('lms_lessons').select('*').in('course_id',ids).order('sort_order');
      if(lr.error){target.innerHTML='<div class="lms-empty">'+escL(lr.error.message)+'</div>';return;}
      lessons=lr.data||[];
      if(currentRole==='student'){
        const pr=await db.from('lms_progress').select('lesson_id,completed_at').eq('student_id',currentProfile.id);
        if(pr.error){target.innerHTML='<div class="lms-empty">'+escL(pr.error.message)+'</div>';return;}
        progress=pr.data||[];
      }
    }
    const completed=new Set(progress.map(p=>p.lesson_id));
    target.innerHTML='<div class="lms-hero"><span class="lms-tag">LEARNING BY DOING</span><h2>Learn a skill. Practise it. Be Prepared.</h2><p>Study short lessons, complete practical activities, revise your topics and track your learning before taking your assigned CBT examination.</p></div>'+
      (staff?staffPanel():'')+
      '<div class="lms-catalog-tools"><h3>Explore learning courses</h3><label>Search courses <input type="search" id="lms-search" placeholder="Search by title or topic"></label><label>Stage <select id="lms-stage"><option value="">All stages</option><option>Pravesh</option><option>Pratham Sopan</option><option>Dwitiya Sopan</option><option>Pravesh &amp; Pratham Sopan Combined</option></select></label><p class="lms-muted" id="lms-count" aria-live="polite"></p></div><div class="lms-course-grid">'+(courseCache.map(c=>{
        const ls=lessons.filter(l=>l.course_id===c.id && (staff||l.is_published));
        const done=ls.filter(l=>completed.has(l.id)).length;
        const pct=ls.length?Math.round(done/ls.length*100):0;
        return '<article class="lms-course-card" data-stage="'+escL(c.level)+'" data-search="'+escL(c.title+' '+(c.description||''))+'"><span class="lms-tag">'+escL(c.level)+'</span><h3>'+escL(c.title)+'</h3><p class="lms-muted">'+escL(c.description)+'</p><div class="lms-progress"><span style="width:'+pct+'%"></span></div><p class="lms-muted">'+(staff?ls.length+' lessons · '+(c.status||'draft'):done+' of '+ls.length+' lessons completed')+'</p><div class="lms-actions"><button class="primary" type="button" data-open-course="'+c.id+'">Open course →</button></div></article>';
      }).join('')||'<div class="lms-empty">No courses are published for your level yet. Ask your examiner to assign a learning course.</div>')+'</div><div id="lms-course-detail"></div>';
    target.querySelectorAll('[data-open-course]').forEach(b=>b.addEventListener('click',()=>openCourse(b.dataset.openCourse,lessons,completed,staff)));
    const search=target.querySelector('#lms-search'),stage=target.querySelector('#lms-stage');
    const filter=()=>{let count=0;target.querySelectorAll('.lms-course-card').forEach(card=>{const match=(!stage.value||card.dataset.stage===stage.value)&&card.dataset.search.toLowerCase().includes(search.value.trim().toLowerCase());card.hidden=!match;if(match)count++;});target.querySelector('#lms-count').textContent=count+' course(s) shown';};
    search.addEventListener('input',filter);stage.addEventListener('change',filter);filter();
    if(staff)wireStaffForms();
  }
  function staffPanel(){
    return '<section class="data-card"><div class="card-kicker">STAFF · COURSE AUTHORING</div><h3>Create a learning course</h3><p class="lms-muted">Create courses for a Scout/Guide section or all students. Add short lessons, practice tasks and resource links.</p><form id="lms-course-form" class="lms-staff-form"><label>Course title<input name="title" required placeholder="e.g. Pravesh & Pratham Sopan Combined"></label><label>Course level<select name="level"><option>All</option><option>Pravesh</option><option>Pratham Sopan</option><option>Pravesh & Pratham Sopan Combined</option><option>Dwitiya Sopan</option></select></label><label>Section<select name="section"><option value="scout">Scouts</option><option value="guide">Guides</option></select></label><label>Publish now<select name="status"><option value="published">Yes — students can see it</option><option value="draft">No — keep as draft</option></select></label><label class="wide">Description<textarea name="description" rows="2" placeholder="What will students learn?"></textarea></label><div class="wide"><button class="primary" type="submit">Create course</button></div></form><div id="lms-staff-message" class="lms-muted" role="status"></div><hr><h3>Add a lesson to a course</h3><form id="lms-lesson-form" class="lms-staff-form"><label>Course<select name="course_id" required><option value="">Choose course</option>'+courseCache.map(c=>'<option value="'+c.id+'">'+escL(c.title)+'</option>').join('')+'</select></label><label>Lesson type<select name="lesson_type"><option value="read">Read / Learn</option><option value="practice">Learning by doing</option><option value="watch">Watch / Demonstration</option><option value="quiz">Quiz / Self-test</option><option value="download">Download material</option></select></label><label class="wide">Lesson title<input name="title" required placeholder="Enter lesson title"></label><label class="wide">Lesson notes / activity<textarea name="content" rows="4" required placeholder="Explain the topic and the activity students should complete"></textarea></label><label class="wide">Optional resource URL<input name="resource_url" type="url" placeholder="https://…"></label><label>Display order<input name="sort_order" type="number" min="1" value="1"></label><label>Publish lesson<select name="is_published"><option value="true">Yes</option><option value="false">No — draft</option></select></label><div class="wide"><button class="primary" type="submit">Add lesson</button></div></form></section>';
  }
  function wireStaffForms(){
    const cf=document.getElementById('lms-course-form');
    if(cf)cf.addEventListener('submit',async e=>{
      e.preventDefault();const f=e.currentTarget,fd=new FormData(f);
      const {data:{user},error:ue}=await db.auth.getUser();if(ue||!user)return toast('Please sign in again.');
      const payload={title:String(fd.get('title')).trim(),level:fd.get('level'),section:currentRole==='admin'?(fd.get('section')||null):(currentProfile.section||null),status:fd.get('status'),description:String(fd.get('description')||''),created_by:user.id};
      const {error}=await db.from('lms_courses').insert(payload);
      if(error){document.getElementById('lms-staff-message').textContent=error.message;return;}
      toast('Course created.');loadCourses();
    });
    const lf=document.getElementById('lms-lesson-form');
    if(lf)lf.addEventListener('submit',async e=>{
      e.preventDefault();const fd=new FormData(e.currentTarget);
      const {data:{user},error:ue}=await db.auth.getUser();if(ue||!user)return toast('Please sign in again.');
      const payload={course_id:fd.get('course_id'),title:String(fd.get('title')).trim(),lesson_type:fd.get('lesson_type'),content:String(fd.get('content')).trim(),resource_url:String(fd.get('resource_url')||'').trim()||null,sort_order:Number(fd.get('sort_order')||1),is_published:fd.get('is_published')==='true',created_by:user.id};
      const {error}=await db.from('lms_lessons').insert(payload);
      if(error){document.getElementById('lms-staff-message').textContent=error.message;return;}
      toast('Lesson added.');loadCourses();
    });
  }
  function openCourse(id,lessons,completed,staff){
    const course=courseCache.find(c=>c.id===id);if(!course)return;
    selectedCourse=id;
    const list=lessons.filter(l=>l.course_id===id && (staff||l.is_published));
    const detail=document.getElementById('lms-course-detail');
    detail.innerHTML='<section class="data-card"><div class="card-kicker">COURSE CONTENT</div><h3>'+escL(course.title)+'</h3><p class="lms-muted">'+escL(course.description)+'</p><div class="lms-lesson-list">'+(list.map((l,i)=>{
      const done=completed.has(l.id);
      return '<div class="lms-lesson-row"><div><span class="lms-tag">'+escL(l.lesson_type.replace('_',' '))+'</span><h3>'+escL((i+1)+'. '+l.title)+'</h3><p class="lms-muted">'+(done?'✓ Completed':'Ready to study')+'</p></div><div class="lms-actions"><button class="secondary" type="button" data-lesson="'+l.id+'">Open lesson</button></div></div>';
    }).join('')||'<div class="lms-empty">No lessons added to this course yet.</div>')+'</div><div id="lms-lesson-detail"></div></section>';
    detail.querySelectorAll('[data-lesson]').forEach(b=>b.addEventListener('click',()=>openLesson(list.find(l=>l.id===b.dataset.lesson),completed,staff)));
    detail.scrollIntoView({behavior:'smooth',block:'start'});
  }
  function openLesson(lesson,completed,staff){
    const box=document.getElementById('lms-lesson-detail');if(!lesson||!box)return;
    const url=lesson.resource_url&&/^https:\/\//i.test(lesson.resource_url)?lesson.resource_url:null;
    box.innerHTML='<article class="lms-lesson-view"><span class="lms-tag">'+escL(lesson.lesson_type)+'</span><h3>'+escL(lesson.title)+'</h3>'+escL(lesson.content)+'<div class="lms-actions">'+(url?'<a class="secondary" target="_blank" rel="noopener" href="'+escL(url)+'">Open learning material ↗</a>':'')+(staff?'':'<button class="primary" id="lms-mark-done" type="button">'+(completed.has(lesson.id)?'Completed ✓':'Mark lesson completed')+'</button>')+'</div></article>';
    const mark=document.getElementById('lms-mark-done');
    if(mark)mark.addEventListener('click',async()=>{
      const {error}=await db.from('lms_progress').upsert({lesson_id:lesson.id,student_id:currentProfile.id,completed_at:new Date().toISOString()},{onConflict:'lesson_id,student_id'});
      if(error){toast(error.message);return;}
      completed.add(lesson.id);toast('Lesson marked completed. Keep practising!');const id=selectedCourse;await loadCourses();if(id){const card=document.querySelector('[data-open-course="'+id+'"]');if(card)card.click();}
    });
    box.scrollIntoView({behavior:'smooth',block:'nearest'});
  }
  const observer=new MutationObserver(()=>{if(document.getElementById('dash-content')?.querySelector('.samagam-nav,.samagam-pages'))addHub();});
  observer.observe(document.getElementById('dash-content')||document.body,{childList:true,subtree:true});
  document.addEventListener('DOMContentLoaded',()=>{if(document.getElementById('dash-content')?.querySelector('.samagam-nav,.samagam-pages'))addHub();});
})();