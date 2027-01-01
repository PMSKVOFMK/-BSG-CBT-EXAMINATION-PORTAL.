/* BSG CBT portal — Supabase Auth + server-checked exam submissions. */
const cfg=window.BSG_CBT_CONFIG||{};
const ready=!!(cfg.url&&cfg.anonKey&&window.supabase);
const db=ready?window.supabase.createClient(cfg.url,cfg.anonKey):null;
let currentRole=null,currentProfile=null,activeExam=null,examTimer=null,saveTimer=null,notificationChannel=null;
const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function toast(t){$("toast").textContent=t;$("toast").classList.remove("hidden");setTimeout(()=>$("toast").classList.add("hidden"),3500)}
function showLogin(role){currentRole=role;$("welcome").classList.add("hidden");$("dashboard").classList.add("hidden");$("auth").classList.remove("hidden");$("auth-title").textContent=role==="admin"?"Administrator Login":role[0].toUpperCase()+role.slice(1)+" Login";$("auth-error").textContent=""}
function goHome(){$("auth").classList.add("hidden");$("dashboard").classList.add("hidden");$("welcome").classList.remove("hidden")}
const logoutButton=$("logout");
async function performPortalLogout(){
 if(logoutButton?.dataset.busy==="1")return;
 if(logoutButton){logoutButton.dataset.busy="1";logoutButton.disabled=true;logoutButton.textContent="Signing out…";}
 try{
  if(db){
   const result=await withPortalTimeout(db.auth.signOut({scope:"local"}),"Sign out",8000);
   if(result?.error)throw result.error;
  }
 }catch(err){console.error("SANKALP sign out:",err)}
 finally{
  try{if(db&&notificationChannel){await db.removeChannel(notificationChannel);notificationChannel=null}}catch(err){console.warn("Notification channel cleanup:",err)}
  try{const projectRef=(cfg.url||"").match(/^https:\/\/([^.]+)\.supabase\.co/i)?.[1];if(projectRef)localStorage.removeItem("sb-"+projectRef+"-auth-token")}catch(err){console.warn("Local session cleanup:",err)}
  currentProfile=null;currentRole=null;activeExam=null;
  if(examTimer)clearInterval(examTimer);if(saveTimer)clearTimeout(saveTimer);
  dashboardLoadPromise=null;dashboardRenderPromise=null;
  document.body.dataset.portalRole="home";
  if($("auth-error"))$("auth-error").textContent="";
  goHome();
  if(logoutButton){logoutButton.dataset.busy="0";logoutButton.disabled=false;logoutButton.textContent="Sign out ↗"}
  if(location.hash)history.replaceState(null,"",location.pathname+location.search);
 }
}
if(logoutButton){
 logoutButton.type="button";
 logoutButton.addEventListener("click",event=>{event.preventDefault();event.stopImmediatePropagation();void performPortalLogout()},true);
}
document.addEventListener("click",event=>{const target=event.target instanceof Element?event.target.closest("#logout"):null;if(target){event.preventDefault();event.stopImmediatePropagation();void performPortalLogout()}},true);
let dashboardLoadPromise=null;
async function loadDashboard(){
 if(dashboardLoadPromise)return dashboardLoadPromise;
 dashboardLoadPromise=(async()=>{
 if(!db){$("auth-error").textContent="Database configuration is missing. Reload after setup.";return}
 const {data:{user},error:userError}=await db.auth.getUser();
 if(userError||!user){$("auth-error").textContent=userError?.message||"Please sign in again.";return}
 const {data:profile,error}=await db.from("profiles").select("*").eq("id",user.id).maybeSingle();
 if(error||!profile){$("auth-error").textContent="Your portal profile is missing or could not be loaded. Contact the administrator."+(error?.message?" ("+error.message+")":"");await db.auth.signOut();return}
 if(currentRole&&profile.role!==currentRole){$("auth-error").textContent="This account does not have the selected role. Please use the correct login page.";await db.auth.signOut();return}
 if(!["admin","examiner","student","unit_leader","patrol_leader","assistant_patrol_leader"].includes(profile.role)){$("auth-error").textContent="This account has no recognised portal role. Contact the administrator.";await db.auth.signOut();return}
 currentProfile=profile;currentRole=profile.role;
 $("staff-hub").classList.add("hidden");$("auth").classList.add("hidden");$("welcome").classList.add("hidden");$("dashboard").classList.remove("hidden");
 $("dash-title").textContent=profile.role==="admin"?"Super Admin Dashboard":profile.role==="examiner"?"Examiner Dashboard":profile.role==="student"?"Student Dashboard":profile.role==="unit_leader"?"Unit Leader Dashboard":profile.role==="patrol_leader"?"Patrol Leader Dashboard":"Assistant Patrol Leader Dashboard";
 const institution=$("dashboard-institution");if(institution)institution.textContent="PM SHRI Kendriya Vidyalaya, Ordnance Factory, Medak, Eddumailaram · School Code: 1525";
 $("user-email").textContent=(profile.full_name||"Portal user")+(profile.section?" · "+profile.section.toUpperCase()+" SECTION":"")+(profile.role==="student"&&profile.candidate_id?" · Student ID: "+profile.candidate_id:" · "+(profile.email||user.email||""))+(profile.role==="examiner"&&profile.examiner_code?" · Examiner ID: "+profile.examiner_code:"");
 try{await renderDashboard()}catch(err){$("dash-content").innerHTML='<div class="data-card"><h3>Dashboard could not be loaded</h3><p class="error">'+esc(err?.message||"Please refresh and try again.")+'</p><button class="secondary" type="button" onclick="renderDashboard()">Retry dashboard</button></div>'}
 })();
 try{return await dashboardLoadPromise;}finally{dashboardLoadPromise=null;}
}
let dashboardRenderPromise=null;
async function renderDashboard(){
 if(dashboardRenderPromise)return dashboardRenderPromise;
 dashboardRenderPromise=(async()=>{
 const root=$("dash-content");root.innerHTML='<div class="data-card dashboard-loading" role="status"><p class="muted">Loading workspace…</p><p class="muted tiny">Connecting to examination records. If this takes too long, an error and retry option will appear.</p></div>';
 try{
  if(currentRole==="admin")await withPortalTimeout(adminDashboard(root),"Super Admin workspace data",16000);
  else if(currentRole==="examiner")await withPortalTimeout(examinerDashboard(root),"Examiner workspace data",16000);
  else if(currentRole==="student")await withPortalTimeout(studentDashboard(root),"Student workspace data",16000);
  else root.innerHTML='<section class="data-card"><span class="eyebrow">UNIT COMMUNICATIONS</span><h2>Leader workspace</h2><p class="muted">Use the notification centre below to send official updates to your students.</p></section>';
 }catch(err){
  console.error("SANKALP dashboard workspace:",err);
  root.innerHTML='<section class="data-card dashboard-error" role="alert"><span class="eyebrow">WORKSPACE CONNECTION</span><h2>Dashboard could not finish loading</h2><p class="error">'+esc(err?.message||"A database request did not complete.")+'</p><p class="muted tiny">Your sign-in is still active. You can retry without signing in again. Existing examination and student records have not been changed.</p><button type="button" class="primary" id="retry-dashboard">Retry workspace loading</button></section>';
  $("retry-dashboard")?.addEventListener("click",()=>renderDashboard());
  return;
 }
 try{await withPortalTimeout(renderNotificationCentre(root),"Notification centre",10000)}
 catch(err){console.error("SANKALP notification centre:",err);root.insertAdjacentHTML("beforeend",'<section class="data-card"><p class="muted tiny">Notification centre is temporarily unavailable: '+esc(err?.message||"Connection timed out.")+'</p></section>')}
 })();
 try{return await dashboardRenderPromise;}finally{dashboardRenderPromise=null;}
}
async function adminDashboard(root){
 const [{data:exams,error:examError},{count:examiners},{count:students},{count:submissions},{data:examinerProfiles,error:profileError},{data:studentProfiles,error:studentError}]=await Promise.all([
  db.from("exams").select("*").order("created_at",{ascending:false}),
  db.from("profiles").select("*",{count:"exact",head:true}).eq("role","examiner"),
  db.from("profiles").select("*",{count:"exact",head:true}).eq("role","student"),
  db.from("submissions").select("*",{count:"exact",head:true}),
  db.from("profiles").select("id,full_name,email,section,examiner_code,created_at").eq("role","examiner").order("created_at",{ascending:false}),
  db.from("profiles").select("id,full_name,candidate_id,scout_guide_number,section,candidate_level,created_at,account_locked").eq("role","student").order("created_at",{ascending:false})
 ]);
 if(examError||profileError||studentError){root.textContent=(examError||profileError||studentError).message;return}
 root.innerHTML=`${adminQueryIssues.length?'<section class="data-card dashboard-query-warning" role="status"><b>Some dashboard data could not be loaded</b><p class="muted tiny">The available sections remain open. Failed requests: '+adminQueryIssues.map(([name,error])=>esc(name)+': '+esc(error?.message||'Request failed')).join(' · ')+'. Use Retry workspace loading to try again.</p><button type="button" class="secondary" id="retry-admin-queries">Retry failed dashboard data</button></section>':''}<div class="stats"><div class="tile"><strong>${exams?.length||0}</strong><span>Examinations</span></div><div class="tile"><strong>${examiners||0}</strong><span>Examiner Profiles</span></div><div class="tile"><strong>${students||0}</strong><span>Registered Students</span></div><div class="tile"><strong>${submissions||0}</strong><span>Submitted Answer Sheets</span></div></div>
 <section class="data-card admin-examiner-profiles"><div class="card-kicker">STAFF MANAGEMENT · SUPER ADMIN</div><h3>Examiner Profiles</h3><p class="muted tiny">Create a separate login for each Scout or Guide examiner. The portal generates the Examiner Login ID automatically.</p>
 <form id="users-form" class="form-grid">
 <label>Examiner full name<input name="full_name" required placeholder="Enter examiner's full name"></label>
 <label>Official email address<input name="email" type="email" required placeholder="examiner@example.com"></label>
 <label>Temporary password<input name="password" type="password" minlength="8" required placeholder="At least 8 characters"></label>
 <label>Assigned section<select name="section" required><option value="">Choose section</option><option value="scout">Scout</option><option value="guide">Guide</option></select></label>
 <div class="wide"><button class="primary" type="submit">Create Examiner Profile &amp; Login</button></div>
 </form><div id="examiner-created" class="created-credentials hidden" role="status"></div>
 <div class="section-title"><h2>Notification sender accounts</h2></div><p class="muted tiny">Create Unit Leader, Patrol Leader and Assistant Patrol Leader logins. These accounts can send notifications to students in their assigned Scout or Guide section.</p><form id="notification-staff-form" class="form-grid"><label>Staff role<select name="role" required><option value="unit_leader">Unit Leader</option><option value="patrol_leader">Patrol Leader</option><option value="assistant_patrol_leader">Assistant Patrol Leader</option></select></label><label>Full name<input name="full_name" required placeholder="Enter staff member name"></label><label>Email address<input name="email" type="email" required placeholder="staff@example.com"></label><label>Temporary password<input name="password" type="password" minlength="8" required placeholder="At least 8 characters"></label><label>Assigned section<select name="section" required><option value="">Choose section</option><option value="scout">Scout</option><option value="guide">Guide</option></select></label><div class="wide"><button class="primary" type="submit">Create notification sender login</button></div></form><div id="notification-staff-created" class="created-credentials hidden" role="status"></div>
 <div class="section-title"><h2>Existing Examiner Profiles</h2></div>
 <div class="table-wrap"><table class="examiner-table"><thead><tr><th>Examiner</th><th>Examiner Login ID</th><th>Email</th><th>Section</th></tr></thead><tbody>${(examinerProfiles||[]).map(p=>'<tr><td>'+esc(p.full_name)+'</td><td><span class="examiner-code">'+esc(p.examiner_code||"—")+'</span></td><td>'+esc(p.email)+'</td><td>'+esc((p.section||"").toUpperCase())+'</td></tr>').join("")||'<tr><td colspan="4">No examiner profiles created yet.</td></tr>'}</tbody></table></div>
 </section>
 <section class="data-card admin-exam-control"><div class="card-kicker">EXAMINATION CONTROL · SUPER ADMIN</div><h3>Create examination</h3><p class="muted tiny">Flexible paper setup: choose the level, examination name, total marks and duration. Add any number of questions; question marks must total the configured maximum.</p>
 <form id="create-exam" class="form-grid">
 <label>Examination / progression<select name="level" required><option value="">Select examination</option><option>Pravesh</option><option>Pratham Sopan</option><option>Pravesh + Pratham Sopan</option><option>Dwitiya Sopan</option></select></label>
 <label>Examination name<input name="exam_name" required maxlength="140" placeholder="e.g. Pravesh &amp; Pratham Sopan Combined — Set B"></label>
 <label>Total marks<input name="total_marks" type="number" min="1" max="1000" step="1" value="100" required></label>
 <label>Duration (minutes)<input name="duration_minutes" type="number" min="1" max="600" step="1" value="180" required></label>
 <label>Start date &amp; time<input name="starts_at" type="datetime-local"></label><label>End date &amp; time<input name="ends_at" type="datetime-local"></label>
 <label class="wide">Student instructions<textarea name="instructions" rows="2" placeholder="Read all questions carefully. Answer every compulsory question."></textarea></label>
 <div class="wide"><button class="primary" type="submit">Create examination draft</button></div></form></section>
 <section class="data-card admin-exam-list"><div class="section-title"><h2>Examination papers &amp; results</h2></div>
 ${(exams||[]).map(x=>'<div class="exam-card"><div class="exam-top"><div><h3>'+esc(x.title)+'</h3><p>'+esc(x.level)+' · '+x.total_marks+' marks · '+x.duration_minutes+' minutes</p></div><span class="status">'+esc(x.status)+'</span></div><div class="action-row"><button class="secondary" onclick="addQuestion(\''+x.id+'\')">Add MCQ &amp; answer key</button><button class="secondary" onclick="setExamStatus(\''+x.id+'\',\'published\')">Open exam</button><button class="secondary" onclick="setExamStatus(\''+x.id+'\',\'closed\')">Close exam</button><button class="secondary" onclick="exportResults(\''+x.id+'\',\'csv\')">Export CSV</button><button class="secondary" onclick="exportResults(\''+x.id+'\',\'xlsx\')">Export Excel</button><button class="secondary" onclick="exportResults(\''+x.id+'\',\'pdf\')">Print / PDF</button></div></div>').join("")||'<p class="muted">No examinations created yet.</p>'}
 </section><div class="notice">Super Admin manages examiner profiles and examination papers. Examiners use the same portal workspace to register students, create student IDs and manage assigned examinations.</div>`;
 $("users-form").addEventListener("submit",createUsers);
 $("notification-staff-form").addEventListener("submit",createNotificationStaffUsers);
 $("create-exam").addEventListener("submit",createExam);
 buildAdminWorkspace(root,studentProfiles||[]);
}
async function createNotificationStaffUsers(e){
 e.preventDefault();const form=e.currentTarget,fd=new FormData(form);
 const user={role:String(fd.get("role")||""),full_name:String(fd.get("full_name")||"").trim(),email:String(fd.get("email")||"").trim(),password:String(fd.get("password")||""),section:String(fd.get("section")||"").trim()};
 const button=form.querySelector('button[type="submit"]');button.disabled=true;button.textContent="Creating staff login…";
 const {data,error}=await db.functions.invoke("admin-create-users",{body:{users:[user]}});
 button.disabled=false;button.textContent="Create notification sender login";
 if(error)return toast(error.message);
 const result=data?.results?.[0];if(!result?.success)return toast(result?.error||data?.error||"Staff account could not be created.");
 const panel=$("notification-staff-created");panel.classList.remove("hidden");
 panel.innerHTML='<div class="created-head">✓ Notification sender account created</div><div class="credential-row"><span>Role</span><b>'+esc(user.role.replaceAll("_"," "))+'</b></div><div class="credential-row"><span>Name</span><b>'+esc(user.full_name)+'</b></div><div class="credential-row"><span>Login email</span><b>'+esc(user.email)+'</b></div><div class="credential-row"><span>Section</span><b>'+esc(user.section.toUpperCase())+'</b></div><p class="tiny muted">Share the login credentials securely with this authorised staff member.</p>';
 form.reset();toast("Notification sender login created.");await renderDashboard();
}

async function createUsers(e){
 e.preventDefault();
 if(currentRole!=="admin")return toast("Only Super Admin can create examiner profiles.");
 const form=e.currentTarget,fd=new FormData(form);
 const user={full_name:String(fd.get("full_name")||"").trim(),email:String(fd.get("email")||"").trim().toLowerCase(),password:String(fd.get("password")||""),section:String(fd.get("section")||"").trim().toLowerCase(),role:"examiner"};
 if(!user.full_name||!user.email||user.password.length<8||!["scout","guide"].includes(user.section))return toast("Complete all examiner details. Password must be at least 8 characters.");
 const button=form.querySelector("button[type=submit]");button.disabled=true;button.textContent="Creating examiner login…";
 const {data,error}=await db.functions.invoke("admin-create-users",{body:{users:[user]}});
 button.disabled=false;button.textContent="Create Examiner Profile & Login";
 if(error)return toast(error.message);
 const result=data?.results?.[0];
 if(!result?.success)return toast(result?.error||data?.error||"Examiner account could not be created.");
 const panel=$("examiner-created");panel.classList.remove("hidden");
 panel.innerHTML='<div class="created-head">✓ Examiner profile and login created</div><div class="credential-row"><span>Examiner</span><b>'+esc(user.full_name)+'</b></div><div class="credential-row"><span>Examiner Login ID</span><b>'+esc(result.examiner_id||"")+'</b></div><div class="credential-row"><span>Temporary Password</span><b>'+esc(user.password)+'</b></div><div class="credential-row"><span>Email</span><b>'+esc(user.email)+'</b></div><div class="credential-row"><span>Assigned Section</span><b>'+esc(user.section.toUpperCase())+'</b></div><p class="tiny muted">Share these login details securely with the examiner. The password is not displayed again after leaving this screen.</p>';
 form.reset();toast("Examiner profile created successfully. Login ID: "+(result.examiner_id||""));
}
function buildAdminWorkspace(root,studentProfiles=[]){
 const stats=root.querySelector(".stats");
 const profile=root.querySelector(".admin-examiner-profiles");
 const examControl=root.querySelector(".admin-exam-control");
 const examList=root.querySelector(".admin-exam-list");
 const notice=root.querySelector(".notice");
 const studentRegister=document.createElement("section");
 studentRegister.className="data-card admin-student-register";
 studentRegister.innerHTML='<div class="card-kicker">STUDENT RECORDS · SUPER ADMIN</div><h3>Student Register</h3><p class="muted tiny">View and search registered student accounts. This page is read-only; account or profile changes are not made here.</p><label class="student-search-label">Search students<input id="admin-student-search" type="search" placeholder="Search by name, Student ID, Scout / Guide number or level"></label><div class="table-wrap"><table class="examiner-table"><thead><tr><th>Student</th><th>Student ID</th><th>Scout / Guide No.</th><th>Section</th><th>Level</th><th>Account</th><th>Registered</th></tr></thead><tbody id="admin-student-rows"></tbody></table></div><p id="admin-student-count" class="muted tiny"></p>';
 const renderStudentRows=(term="")=>{const q=term.trim().toLowerCase();const rows=studentProfiles.filter(p=>[p.full_name,p.candidate_id,p.scout_guide_number,p.section,p.candidate_level].some(v=>String(v||"").toLowerCase().includes(q)));const body=studentRegister.querySelector("#admin-student-rows");body.innerHTML=rows.map(p=>'<tr><td>'+esc(p.full_name||"—")+'</td><td>'+esc(p.candidate_id||"—")+'</td><td>'+esc(p.scout_guide_number||"—")+'</td><td>'+esc((p.section||"—").toUpperCase())+'</td><td>'+esc(p.candidate_level||"—")+'</td><td><span class="status">'+(p.account_locked?"Locked":"Active")+'</span></td><td>'+esc(p.created_at?new Date(p.created_at).toLocaleDateString():"—")+'</td></tr>').join("")||'<tr><td colspan="7">No matching student records found.</td></tr>';studentRegister.querySelector("#admin-student-count").textContent="Showing "+rows.length+" of "+studentProfiles.length+" registered students.";};
 renderStudentRows();
 const shell=document.createElement("div");shell.className="samagam-layout";
 const sidebar=document.createElement("aside");sidebar.className="samagam-sidebar";
 sidebar.innerHTML='<div class="samagam-side-brand"><span>⚜</span><div><b>STAFF WORKSPACE</b><small>Super Admin Control Desk</small></div></div><div class="samagam-nav-label">MAIN MENU</div>';
 const nav=document.createElement("nav");nav.className="samagam-nav";const pages=document.createElement("div");pages.className="samagam-pages";
 const add=(id,title,nodes)=>{const p=document.createElement("section");p.className="samagam-page";p.dataset.page=id;const h=document.createElement("div");h.className="samagam-page-heading";h.innerHTML='<span class="eyebrow">BHARAT SCOUTS &amp; GUIDES · CBT</span><h2>'+title+'</h2>';p.appendChild(h);nodes.filter(Boolean).forEach(n=>p.appendChild(n));pages.appendChild(p)};
 const items=[["overview","▦","Dashboard"],["students","♙","Student Register"],["examiners","♙","Examiner Profiles"],["exams","◷","Examination Management"],["reports","▤","Results & Exports"],["lms","▣","Learning Management System"]];
 items.forEach(([id,ic,title])=>{const b=document.createElement("button");b.type="button";b.dataset.page=id;b.innerHTML='<span class="nav-icon">'+ic+'</span><span>'+title+'</span><span class="nav-chevron">›</span>';b.addEventListener("click",()=>{pages.querySelectorAll(".samagam-page").forEach(p=>p.classList.toggle("active",p.dataset.page===id));nav.querySelectorAll("button").forEach(x=>x.classList.toggle("active",x===b));applyPortalLanguage()});nav.appendChild(b)});
 sidebar.appendChild(nav);const foot=document.createElement("div");foot.className="samagam-side-foot";foot.textContent="Super Admin · Full administration access";sidebar.appendChild(foot);
 add("overview","Dashboard Overview",[stats,notice]);
 add("students","Student Register",[studentRegister]);
 add("examiners","Examiner Profiles",[profile]);
 const lmsNotice=document.createElement("section");lmsNotice.className="data-card lms-coming-soon";lmsNotice.innerHTML='<div class="card-kicker">FUTURE MODULE</div><h3>Learning Management System</h3><p class="muted">Learning resources</p><p class="muted tiny">Open the Learning &amp; CBT workspace to view available courses and lessons.</p>';
 add("lms","Learning Management System",[lmsNotice]);
 add("exams","Examination Management",[examControl,examList]);
 add("reports","Results & Exports",[examList.cloneNode(true)]);
 shell.appendChild(sidebar);shell.appendChild(pages);root.replaceChildren(shell);const search=studentRegister.querySelector("#admin-student-search");search.addEventListener("input",()=>renderStudentRows(search.value));const first=nav.querySelector("button");if(first)first.click();
}

/* Student Notification Centre — live inbox, ten-day auto-archive and searchable history. */
async function renderNotificationCentre(root){
 const senderRoles=["admin","examiner","unit_leader","patrol_leader","assistant_patrol_leader"];
 const canSend=senderRoles.includes(currentRole);
 const isStudent=currentRole==="student";
 const {data:notes,error}=await db.from("student_notifications").select("*")
   .eq(isStudent?"recipient_id":"sender_id",currentProfile.id)
   .order("created_at",{ascending:false}).limit(1000);
 if(error){root.insertAdjacentHTML("beforeend",'<section class="data-card"><h3>Notifications</h3><p class="error">'+esc(error.message)+'</p></section>');return}
 const rows=notes||[];

 const unread=rows.filter(n=>!n.read_at).length;
 const section=document.createElement("section");section.className="data-card notification-centre";section.id="notification-centre";
 section.innerHTML=`
 <div class="notification-heading"><div><span class="eyebrow">SANKALP COMMUNICATIONS</span><h2><span aria-hidden="true">🔔</span> SANKALP Notification Centre</h2><p class="muted tiny">${isStudent?"Messages from your authorised school and Scouting leaders.":"Send announcements directly to student dashboards."}</p></div><span class="notification-count">${isStudent?unread+" unread":rows.length+" sent"}</span></div>
 ${canSend?`<form id="notification-compose" class="notification-compose">
  <label>Notification title<input name="title" maxlength="140" required placeholder="e.g. Important examination announcement"></label>
  <label>Message<textarea name="message" rows="3" maxlength="5000" required placeholder="Write the message for students…"></textarea></label>
  <label>Send to<select name="audience" required>
   <option value="all">All students</option><option value="scout">Scout section</option><option value="guide">Guide section</option>
   <option value="level:Pravesh">Pravesh students</option><option value="level:Pratham Sopan">Pratham Sopan students</option><option value="level:Dwitiya Sopan">Dwitiya Sopan students</option>
   <option value="level:Pravesh + Pratham Sopan">Combined Pravesh + Pratham students</option>
  </select></label>
  <button class="primary" type="submit">Send notification to students</button>
  <p class="muted tiny">Notifications move automatically to Archive after 10 days. Archived messages remain available in search.</p>
 </form>`:''}
 <div class="notification-tools">
  <input id="notification-search" type="search" placeholder="Search message, sender or title…" aria-label="Search notifications">
  <input id="notification-date" type="date" aria-label="Find notifications by date">
  <div class="notification-tabs"><button type="button" class="active" data-view="inbox">${isStudent?"Inbox":"Sent"}</button>${isStudent?'<button type="button" data-view="unread">Unread</button>':''}<button type="button" data-view="archive">Archive</button></div>
 </div>
 <div id="notification-list" class="notification-list" aria-live="polite"></div>`;
 root.appendChild(section);
 if(isStudent){
  if(notificationChannel)db.removeChannel(notificationChannel);
  notificationChannel=db.channel("student-notifications-"+currentProfile.id).on("postgres_changes",{event:"INSERT",schema:"public",table:"student_notifications",filter:"recipient_id=eq."+currentProfile.id},()=>{toast("You have a new notification.");renderDashboard()}).subscribe();
 }

 let view="inbox";
 const search=section.querySelector("#notification-search"),date=section.querySelector("#notification-date"),list=section.querySelector("#notification-list");
 function renderList(){
  const q=search.value.trim().toLowerCase(),day=date.value;
  const filtered=rows.filter(n=>{
   const archived=Date.now()-new Date(n.created_at).getTime()>=10*86400000;
   if(view==="archive"&&!archived)return false;
   if(view==="inbox"&&archived)return false;
   if(view==="unread"&&(archived||n.read_at))return false;
   if(day&&new Date(n.created_at).toLocaleDateString("en-CA")!==day)return false;
   const senderName=n.sender_name||"Portal staff";
   const hay=[n.title,n.message,senderName].join(" ").toLowerCase();
   return !q||hay.includes(q);
  });
  list.innerHTML=filtered.map(n=>{
   const archived=Date.now()-new Date(n.created_at).getTime()>=10*86400000;
   const stamp=new Date(n.created_at).toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short"}),archiveDate=new Date(new Date(n.created_at).getTime()+10*86400000).toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short"});
   return '<article class="notification-item '+(!n.read_at&&isStudent?'notification-unread':'')+'"><div class="notification-item-top"><b>'+esc(n.title)+'</b><span class="notification-status">'+(archived?"Archived":!n.read_at&&isStudent?"Unread":"Read")+'</span></div><p>'+esc(n.message).replace(/\n/g,"<br>")+'</p><div class="notification-meta"><span>From: '+esc(n.sender_name||"Portal staff")+'</span><time>Received: '+esc(stamp)+' · Archive date: '+esc(archiveDate)+'</time></div>'+(isStudent&&!n.read_at?'<button type="button" class="secondary notification-read" data-id="'+esc(n.id)+'">Mark as read</button>':'')+'</article>';
  }).join("")||'<p class="muted notification-empty">No notifications found for this view or search.</p>';
  list.querySelectorAll(".notification-read").forEach(btn=>btn.addEventListener("click",async()=>{
   const {error:updateError}=await db.from("student_notifications").update({read_at:new Date().toISOString()}).eq("id",btn.dataset.id);
   if(updateError)return toast(updateError.message);
   await renderDashboard();
  }));
 }
 section.querySelectorAll("[data-view]").forEach(btn=>btn.addEventListener("click",()=>{
  view=btn.dataset.view;section.querySelectorAll("[data-view]").forEach(x=>x.classList.toggle("active",x===btn));renderList();
 }));
 search.addEventListener("input",renderList);date.addEventListener("change",renderList);renderList();

 const compose=section.querySelector("#notification-compose");
 if(compose)compose.addEventListener("submit",async e=>{
  e.preventDefault();
  const fd=new FormData(compose),title=String(fd.get("title")||"").trim(),message=String(fd.get("message")||"").trim(),audience=String(fd.get("audience")||"all");
  let query=db.from("profiles").select("id").eq("role","student");
  if(currentProfile.section&&["unit_leader","patrol_leader","assistant_patrol_leader"].includes(currentRole))query=query.eq("section",currentProfile.section);
  if(audience==="scout"||audience==="guide")query=query.eq("section",audience);
  else if(audience.startsWith("level:"))query=query.eq("candidate_level",audience.slice(6));
  const {data:recipients,error:recipientError}=await query.limit(1000);
  if(recipientError)return toast("Could not load student recipients: "+recipientError.message);
  if(!recipients?.length)return toast("No students match this notification audience.");
  const payload=recipients.map(p=>({recipient_id:p.id,sender_id:currentProfile.id,sender_role:currentRole,sender_name:currentProfile.full_name||"Portal staff",title,message}));
  const {error:sendError}=await db.from("student_notifications").insert(payload);
  if(sendError)return toast("Notification could not be sent: "+sendError.message);
  toast("Notification sent to "+payload.length+" student(s).");
  await renderDashboard();
 });
}

function resultCategory(marks,totalMarks=100){const pct=Number(totalMarks)>0?(Number(marks)||0)/Number(totalMarks)*100:0;return pct>=90?'First Class':pct>=70?'Second Class':pct>=50?'Third Class':'Fail'}
async function studentDashboard(root){
 const {data:as,error}=await db.from('exam_assignments').select('id,exam_id,exams(*)').eq('student_id',currentProfile.id);
 if(error){root.textContent=error.message;return}
 const {data:subs,error:se}=await db.from('submissions').select('exam_id,status,marks_awarded,published_at').eq('student_id',currentProfile.id);
 if(se){root.textContent=se.message;return}
 root.innerHTML='<div class="section-title"><h2>My examinations</h2></div>'+(as||[]).map(a=>{
  const x=a.exams||{},s=(subs||[]).find(z=>z.exam_id===x.id);let result='';
  if(s&&s.status==='published'){const m=Number(s.marks_awarded)||0;result='<div class="notice"><b>Result published</b><p>'+m+' / '+x.total_marks+' marks · '+resultCategory(m,x.total_marks)+' · '+(m>=Number(x.total_marks)*0.5?'PASS':'NOT QUALIFIED')+'</p></div>'}
  else if(s){result='<p class="muted">Your submission is recorded. The result has not yet been published.</p>'}
  else if(x.status==='published'){result='<button onclick="startExam(\''+x.id+'\')">Start examination</button>'}
  else{result='<p class="muted">This examination is not open yet.</p>'}
  return '<div class="exam-card"><div class="exam-top"><div><h3>'+esc(x.title)+'</h3><p>'+esc(x.level)+' · '+x.total_marks+' marks · '+x.duration_minutes+' minutes</p></div><span class="status">'+esc(s?s.status:x.status)+'</span></div>'+result+'<div class="action-row"><button class="secondary" onclick="printAdmitCard(\''+x.id+'\')">Print / Download Admit Card</button></div></div>'
 }).join('')||'<div class="data-card">No examinations assigned yet.</div>';
 buildStudentWorkspace(root);
}

function buildStudentWorkspace(root){
 const examContent=document.createElement("section");
 examContent.className="data-card student-exam-content";
 while(root.firstChild)examContent.appendChild(root.firstChild);
 const examCards=[...examContent.querySelectorAll(".exam-card")];
 const assigned=examCards.length;
 const open=examCards.filter(c=>/published/i.test(c.querySelector(".status")?.textContent||"")).length;
 const completed=examCards.filter(c=>/submitted|reviewed|published/i.test(c.querySelector(".status")?.textContent||"")).length;
 const stats=document.createElement("div");stats.className="stats";
 stats.innerHTML='<div class="tile"><strong>'+assigned+'</strong><span>Assigned examinations</span></div><div class="tile"><strong>'+open+'</strong><span>Currently open</span></div><div class="tile"><strong>'+completed+'</strong><span>Submitted / completed</span></div><div class="tile"><strong>'+esc((currentProfile.section||"").toUpperCase())+'</strong><span>Scout / Guide section</span></div>';
 const completion=document.createElement("section");completion.className="sankalp-profile-completion";
 const fields=["full_name","candidate_id","section","scout_guide_number","candidate_level","father_name"];
 const filled=fields.filter(k=>String(currentProfile[k]||"").trim()).length;
 completion.innerHTML='<div class="sankalp-profile-ring" aria-label="Registered profile fields"><strong>'+filled+'/'+fields.length+'</strong></div><div><h3>Profile completion</h3><p>'+filled+' of '+fields.length+' registered profile fields available.</p><button type="button" class="secondary" data-profile-open>My Profile</button></div>';
 completion.querySelector("button").addEventListener("click",()=>openAdminModule("profile"));
 const profile=document.createElement("section");profile.className="data-card";
 profile.innerHTML='<div class="card-kicker">STUDENT PROFILE</div><h3>My registered details</h3><div class="credential-row"><span>Full name</span><b>'+esc(currentProfile.full_name||"")+'</b></div><div class="credential-row"><span>Student ID</span><b>'+esc(currentProfile.candidate_id||"—")+'</b></div><div class="credential-row"><span>Section</span><b>'+esc((currentProfile.section||"").toUpperCase())+'</b></div><div class="credential-row"><span>Scout / Guide Number</span><b>'+esc(currentProfile.scout_guide_number||"—")+'</b></div><div class="credential-row"><span>Examination level</span><b>'+esc(currentProfile.candidate_level||"—")+'</b></div><div class="credential-row"><span>Father name</span><b>'+esc(currentProfile.father_name||"—")+'</b></div><p class="muted tiny">Your BSG UID is used as your initial password. It is not displayed in your profile.</p>';
 const help=document.createElement("section");help.className="data-card";
 help.innerHTML='<div class="card-kicker">STUDENT HELP DESK</div><h3>Before you start an examination</h3><ul class="student-help-list"><li>Open My Examinations and check the examination status and schedule.</li><li>Download or print your admit card before the examination.</li><li>Use a stable internet connection and keep your device charged.</li><li>Read the instructions carefully before starting. The timer begins when you confirm Start.</li><li>Use the question palette to move between questions. Your answers are saved to Supabase while you work.</li><li>Submit once you have reviewed your answers. A submitted examination cannot be restarted.</li></ul>';
 const shell=document.createElement("div");shell.className="samagam-layout";
 const sidebar=document.createElement("aside");sidebar.className="samagam-sidebar";
 sidebar.innerHTML='<div class="samagam-side-brand"><span>⚜</span><div><b>STUDENT WORKSPACE</b><small>Student Examination Desk</small></div></div><div class="samagam-nav-label">MY PORTAL</div>';
 const nav=document.createElement("nav");nav.className="samagam-nav";
 const pages=document.createElement("div");pages.className="samagam-pages";
 const addPage=(id,title,nodes)=>{const page=document.createElement("section");page.className="samagam-page";page.dataset.page=id;const head=document.createElement("div");head.className="samagam-page-heading";head.innerHTML='<span class="eyebrow">BHARAT SCOUTS &amp; GUIDES · STUDENT PORTAL</span><h2>'+title+'</h2>';page.appendChild(head);nodes.filter(Boolean).forEach(n=>page.appendChild(n));pages.appendChild(page)};
 const items=[["overview","⌂","Dashboard"],["myexams","▤","CBT Examinations"],["profile","♙","My Profile"],["help","?","Instructions"]];
 items.forEach(([id,icon,title])=>{const b=document.createElement("button");b.type="button";b.dataset.page=id;b.dataset.title=title;b.innerHTML='<span class="nav-icon">'+icon+'</span><span>'+title+'</span><span class="nav-chevron">›</span>';b.addEventListener("click",()=>openAdminModule(id));nav.appendChild(b)});
 sidebar.appendChild(nav);const foot=document.createElement("div");foot.className="samagam-side-foot";foot.textContent="Student access · Your own examinations only";sidebar.appendChild(foot);
 const welcome=document.createElement("section");welcome.className="data-card student-welcome-panel";welcome.innerHTML='<div class="card-kicker">WELCOME TO YOUR EXAMINATION DESK</div><h3>Welcome, '+esc(currentProfile.full_name||"Student")+'</h3><p class="muted">Your assigned examinations, admit cards and published results appear in My Examinations.</p>';
 const quick=document.createElement("div");quick.className="student-quick-actions";quick.innerHTML='<button type="button" class="primary" data-go-exams>My Examinations →</button><button type="button" class="secondary" data-go-learning>Learning Modules →</button>';
 quick.querySelector("[data-go-exams]").onclick=()=>openAdminModule("myexams");
 quick.querySelector("[data-go-learning]").onclick=()=>{const b=nav.querySelector('button[data-page="lms"]');if(b)b.click();else toast("Learning modules are loading. Please try again.")};
 welcome.appendChild(quick);
 addPage("overview","Member Dashboard",[welcome,completion,stats]);
 addPage("myexams","My Examinations",[examContent]);
 addPage("profile","My Profile",[completion.cloneNode(true),profile]);
 addPage("help","Examination Instructions",[help]);
 shell.appendChild(sidebar);shell.appendChild(pages);root.replaceChildren(shell);openAdminModule("overview");
}

async function printAdmitCard(examId){
 const w=window.open("","_blank");if(!w)return toast("Allow pop-ups to print the admit card.");
 const {data:exam,error}=await db.from("exams").select("*").eq("id",examId).single();
 if(error||!exam){w.close();return toast(error?.message||"Examination not found.");}
 const fmt=v=>v?new Date(v).toLocaleString():"To be announced";
 w.document.write('<!doctype html><html><head><title>BSG CBT Admit Card</title><style>body{font:14px Arial;color:#172b43;padding:30px}.card{max-width:760px;margin:auto;border:2px solid #173f69;padding:28px;border-radius:14px}.head{text-align:center;border-bottom:2px solid #d9a52e;padding-bottom:16px}.crest{font-size:38px;color:#173f69}.muted{color:#65768a}.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:25px 0}.field{border-bottom:1px solid #dce4ed;padding:8px}.field b{display:block;margin-top:6px}.note{background:#f4f7fb;padding:12px;border-radius:8px}@media print{button{display:none}}</style></head><body><article class="card"><header class="head"><div class="crest">⚜</div><h1>THE BHARAT SCOUTS &amp; GUIDES</h1><h2>CBT EXAMINATION — ADMIT CARD</h2><p class="muted">Independent examination portal</p></header><div class="grid"><div class="field">Student Name<b>'+esc(currentProfile.full_name)+'</b></div><div class="field">Student ID<b>'+esc(currentProfile.candidate_id||"")+'</b></div><div class="field">Section<b>'+esc((currentProfile.section||"").toUpperCase())+'</b></div><div class="field">Scout / Guide Number<b>'+esc(currentProfile.scout_guide_number||"")+'</b></div><div class="field">Examination Level<b>'+esc(exam.level)+'</b></div><div class="field">Examination Title<b>'+esc(exam.title)+'</b></div><div class="field">Start Date &amp; Time<b>'+esc(fmt(exam.starts_at))+'</b></div><div class="field">Closing Date &amp; Time<b>'+esc(fmt(exam.ends_at))+'</b></div></div><div class="note"><b>Instructions</b><p>'+esc(exam.instructions||"Use your Student ID and BSG UID to sign in. Keep this admit card available during the examination.")+'</p><p>Duration: '+exam.duration_minutes+' minutes · Maximum Marks: '+exam.total_marks+'</p></div><p class="muted">Do not share your BSG UID or password with anyone.</p><button onclick="window.print()">Print / Save as PDF</button></article></body></html>');
 w.document.close();
}
async function startExam(id){if(document.documentElement.requestFullscreen)document.documentElement.requestFullscreen().catch(()=>{});const {data:started,error:se}=await db.rpc("start_exam",{p_exam_id:id});if(se)return toast(se.message);const {data:exam,error}=await db.from("exams").select("*").eq("id",id).single();const {data:questions,error:qe}=await db.from("questions").select("*").eq("exam_id",id).order("position");if(error||qe||!questions?.length)return toast("Questions are not available yet.");activeExam={exam,questions,startedAt:new Date(started).getTime()};const root=$("dash-content");root.innerHTML=`<div class="exam-top"><div><span class="eyebrow">EXAM IN PROGRESS</span><h2>${esc(exam.title)}</h2><p>${exam.total_marks} marks · ${exam.duration_minutes} minutes</p></div><div class="status" id="timer"></div></div><div class="notice">Your start time is recorded by the server. Do not close the page before submitting. If the exam window or duration expires, the server will reject late submissions.</div><form id="exam-form">${questions.map((q,i)=>`<div class="question"><b>Q${i+1}. ${esc(q.question_text)}</b><p class="muted tiny">${q.marks} marks</p>${q.question_type==="mcq"?(q.options||[]).map(o=>`<label><input type="radio" name="q_${q.id}" value="${esc(o)}"> ${esc(o)}</label>`).join(""):`<textarea class="answer-input" name="q_${q.id}" placeholder="Type your answer…"></textarea>`}</div>`).join("")}<button class="primary">Submit examination</button></form>`;const tick=()=>{const left=Math.max(0,Math.ceil((activeExam.startedAt+exam.duration_minutes*60000-Date.now())/1000));$("timer").textContent=Math.floor(left/60)+":"+String(left%60).padStart(2,"0");if(left===10)toast("10 seconds remaining. Check any unanswered questions.");if(left<=0){clearInterval(examTimer);submitExam(true)}};tick();examTimer=setInterval(tick,1000);$("exam-form").addEventListener("submit",e=>{e.preventDefault();submitExam(false)})}
async function submitExam(auto){if(!activeExam)return;clearInterval(examTimer);const form=$("exam-form");if(!form)return;const fd=new FormData(form);const answers=activeExam.questions.map(q=>({question_id:q.id,answer_text:String(fd.get("q_"+q.id)||"")}));const {error}=await db.rpc("submit_exam",{p_exam_id:activeExam.exam.id,p_answers:answers});activeExam=null;if(error){toast(error.message);return}toast(auto?"Time expired. Submission received if within the server deadline.":"Examination submitted successfully.");await studentDashboard($("dash-content"))}
async function examinerDashboard(root){
 const {data:exams,error:ee}=await db.from("exams").select("*").order("created_at",{ascending:false});
 if(ee){root.textContent=ee.message;return}
 const {data:subs,error}=await db.from("submissions").select("*,exams(title,total_marks),answers(*,questions(question_text,marks,question_type))").order("submitted_at",{ascending:true});
 if(error){root.textContent=error.message;return}
 const ids=[...new Set((subs||[]).map(s=>s.student_id))];
 const {data:profiles}=ids.length?await db.from("profiles").select("id,full_name,email,candidate_id,section").in("id",ids):{data:[]};
 const {data:proctorEvents}=await db.from("proctoring_events").select("*").order("created_at",{ascending:false}).limit(100);
 const pmap=Object.fromEntries((profiles||[]).map(p=>[p.id,p]));
 root.innerHTML=`<div class="data-card"><div class="card-kicker">STUDENT REGISTRATION · 01</div><h3>Register a Scout / Guide candidate</h3><p class="muted tiny">The examiner enters the student's details. The seven-digit Student ID becomes the login ID, and the BSG UID number is automatically set as the password. No student email address is required.</p><form id="student-users-form" class="form-grid">
 <label>Student full name<input name="full_name" required autocomplete="name" placeholder="Enter student's full name"></label>
 <label>Father's name<input name="father_name" required placeholder="Enter father's name"></label>
 <label>Scout / Guide Section<select name="section" required><option value="">Select section</option><option value="scout">Scout</option><option value="guide">Guide</option></select></label><label>Scout / Guide Number<input name="scout_guide_number" required placeholder="Enter Scout / Guide number"></label>
 <label>Examination Level<select name="candidate_level" required><option value="">Select examination level</option><option>Pravesh</option><option>Pratham Sopan</option><option>Dwitiya Sopan</option></select></label>
 <label>BSG UID Number<input name="bsg_uid" required inputmode="numeric" pattern="[0-9]{6,20}" minlength="6" maxlength="20" placeholder="Enter BSG UID number"></label>
 <fieldset class="wide id-choice"><legend>Student ID type</legend><label class="choice-inline"><input type="radio" name="candidate_id_mode" value="existing" checked> Existing Student ID</label><label class="choice-inline"><input type="radio" name="candidate_id_mode" value="generated"> Non-existing — generate a new ID</label><label id="candidate-id-entry">Enter existing seven-digit Student ID<input id="candidate-id-input" name="candidate_id" required inputmode="numeric" pattern="[0-9]{7}" minlength="7" maxlength="7" placeholder="Enter the already-issued ID"></label><small>Existing IDs are preserved. New IDs are generated by the secure server and checked for uniqueness across Scouts and Guides.</small></fieldset>
 <div class="wide"><button class="primary">Create student login account</button></div>
 </form><div id="student-created" class="created-credentials hidden" role="status"></div></div>
 <div class="section-title"><h2>Available examinations for student assignment</h2></div>
 ${(exams||[]).map(x=>`<div class="exam-card"><div class="exam-top"><div><h3>${esc(x.title)}</h3><p>${esc(x.level)} · ${x.total_marks} marks · ${x.duration_minutes} minutes</p></div><span class="status">${esc(x.status)}</span></div><div class="action-row"><button class="secondary" onclick="assignExam('${x.id}')">Assign test to matching students</button></div></div>`).join("")||'<p class="muted">No examination papers have been created by Super Admin yet.</p>'}
 <div class="section-title"><h2>Submitted answer sheets & marking</h2></div>
 ${(subs||[]).map(s=>`<div class="data-card"><h3>${esc(s.exams?.title)} — ${esc(pmap[s.student_id]?.full_name||pmap[s.student_id]?.email||"Student")}</h3><p class="muted tiny">Submitted: ${new Date(s.submitted_at).toLocaleString()} · ${esc(s.status)}</p>${(s.answers||[]).map(a=>`<div class="question"><b>${esc(a.questions?.question_text)}</b><p>${esc(a.answer_text||"No answer")}</p><p class="muted tiny">Automatic MCQ marks: ${a.auto_marks||0}</p><label>Examiner marks (max ${a.questions?.marks})<input type="number" min="0" max="${a.questions?.marks}" step="0.5" id="mark-${a.id}" value="${a.marks_awarded??a.auto_marks??0}"></label><button class="secondary" onclick="saveMark('${a.id}')">Save marks</button></div>`).join("")}<button onclick="publishResult('${s.id}')">Finalise & publish result</button></div>`).join("")||'<p class="muted">No submitted scripts yet.</p>'}
 <section class="data-card"><div class="section-title"><h2>Remote examination monitoring</h2><span class="status">Incident log</span></div><p class="muted tiny">Tab changes, loss of browser focus, full-screen exits and copy/paste attempts are logged as review alerts, not automatic proof of misconduct.</p>${(proctorEvents||[]).map(ev=>'<div class="event-row"><b>'+esc(pmap[ev.student_id]?.full_name||'Student')+'</b><span>'+esc(ev.event_type.replaceAll('_',' '))+'</span><small>'+new Date(ev.created_at).toLocaleString()+'</small></div>').join('')||'<p class="muted">No monitoring incidents recorded.</p>'}</section><div class="notice">Question papers, answer keys, examination schedules and opening/closing are controlled by Super Admin. Examiners register students and assign the relevant examination.</div>`;
 $("student-users-form").addEventListener("submit",async e=>{
 e.preventDefault();
 const form=e.currentTarget,fd=new FormData(form);
 const student={full_name:String(fd.get("full_name")||"").trim(),father_name:String(fd.get("father_name")||"").trim(),scout_guide_number:String(fd.get("scout_guide_number")||"").trim(),candidate_level:String(fd.get("candidate_level")||"").trim(),section:String(fd.get("section")||"").trim(),bsg_uid:String(fd.get("bsg_uid")||"").trim(),candidate_id_mode:String(fd.get("candidate_id_mode")||"existing"),candidate_id:String(fd.get("candidate_id")||"").trim(),role:"student"};
 if(!["scout","guide"].includes(student.section))return toast("Choose Scout or Guide section.");
 if(student.candidate_id_mode==="existing"&&!/^\d{7}$/.test(student.candidate_id))return toast("Enter the existing seven-digit Student ID.");
 if(!["existing","generated"].includes(student.candidate_id_mode))return toast("Choose Existing or Generate New Student ID.");
 if(!/^\d{6,20}$/.test(student.bsg_uid))return toast("Enter a valid numeric BSG UID number (6–20 digits).");
 const button=form.querySelector("button[type=submit],button:not([type])");button.disabled=true;button.textContent="Creating secure login…";
 const {data,error}=await db.functions.invoke("admin-create-users",{body:{student}});
 button.disabled=false;button.textContent="Create student login account";
 if(error)return toast(error.message);
 const result=data?.results?.[0];
 if(!result?.success)return toast(result?.error||data?.error||"Student account could not be created.");
 const panel=$("student-created");panel.classList.remove("hidden");
 panel.innerHTML='<div class="created-head">✓ Student account created successfully</div><div class="credential-row"><span>Student</span><b>'+esc(student.full_name)+'</b></div><div class="credential-row"><span>Student Login ID</span><b>'+esc(result.candidate_id||student.candidate_id)+'</b></div><div class="credential-row"><span>Initial Password</span><b>'+esc(student.bsg_uid)+'</b></div><div class="credential-row"><span>Section</span><b>'+esc(student.section.toUpperCase())+'</b></div><div class="credential-row"><span>Scout / Guide Number</span><b>'+esc(student.scout_guide_number)+'</b></div><div class="credential-row"><span>Examination Level</span><b>'+esc(student.candidate_level)+'</b></div><p class="tiny muted">Give the Student ID and BSG UID to the student securely. The password itself is not stored in the profile table.</p>';
 form.reset();const idMode=form.querySelector('input[name="candidate_id_mode"]:checked');if(idMode)idMode.dispatchEvent(new Event("change",{bubbles:true}));toast("Student login created.");
});
 form.querySelectorAll('input[name="candidate_id_mode"]').forEach(r=>r.addEventListener("change",()=>{const generated=r.value==="generated"&&r.checked;const input=$("candidate-id-input");$("candidate-id-entry").classList.toggle("hidden",generated);input.required=!generated;input.disabled=generated;if(generated)input.value="";}));
 const bulk=document.createElement("div");bulk.className="data-card";bulk.innerHTML='<h3>Bulk register students from Excel</h3><p class="muted tiny">Upload .xlsx/.xls with columns: full_name, father_name, scout_guide_number, candidate_level, bsg_uid, candidate_id, candidate_id_mode, section. Use candidate_id_mode=existing or generated.</p><input id="candidate-xlsx" type="file" accept=".xlsx,.xls"><button type="button" class="secondary" id="import-candidates">Import Excel sheet</button><div id="bulk-created" class="created-credentials hidden"></div>';
 const registration=$("student-users-form");registration.parentElement.insertBefore(bulk,registration.nextSibling);
 $("import-candidates").addEventListener("click",async()=>{
  const file=$("candidate-xlsx").files[0];if(!file)return toast("Choose an Excel file first.");
  const wb=XLSX.read(await file.arrayBuffer(),{type:"array"});const rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{defval:""});
  if(!rows.length)return toast("The Excel sheet is empty.");if(rows.length>100)return toast("Import a maximum of 100 candidates at a time.");
  const users=rows.map(r=>({full_name:String(r.full_name||r.name||"").trim(),father_name:String(r.father_name||"").trim(),scout_guide_number:String(r.scout_guide_number||"").trim(),candidate_level:String(r.candidate_level||"").trim(),bsg_uid:String(r.bsg_uid||"").trim(),candidate_id:String(r.candidate_id||"").trim(),candidate_id_mode:String(r.candidate_id_mode||"existing").trim().toLowerCase(),section:String(r.section||"").trim().toLowerCase(),role:"student"}));
  if(users.some(u=>!u.full_name||!u.father_name||!u.scout_guide_number||!u.candidate_level||(u.candidate_id_mode==="existing"&&!/^\d{7}$/.test(u.candidate_id))||!["existing","generated"].includes(u.candidate_id_mode)||!/^\d{6,20}$/.test(u.bsg_uid)||!["scout","guide"].includes(u.section)))return toast("Check required columns, Student ID type, BSG UIDs and Scout/Guide sections.");
  const btn=$("import-candidates");btn.disabled=true;const {data,error}=await db.functions.invoke("admin-create-users",{body:{users}});btn.disabled=false;
  if(error)return toast(error.message);const results=data?.results||[],ok=results.filter(x=>x.success),bad=results.filter(x=>!x.success);const box=$("bulk-created");box.classList.remove("hidden");box.innerHTML="<b>"+ok.length+" created · "+bad.length+" failed</b>"+(ok.length?"<ul>"+ok.map(x=>"<li>"+esc(x.candidate_id||"Student ID created")+"</li>").join("")+"</ul>":"")+(bad.length?"<ul>"+bad.map(x=>"<li>"+esc(x.candidate_id||"Row")+": "+esc(x.error)+"</li>").join("")+"</ul>":"");toast("Bulk registration completed.");
 });
 buildExaminerWorkspace(root);
}

async function buildExaminerWorkspace(root){
 const reg=$("student-users-form")?.closest(".data-card"),bulk=reg?.querySelector("#candidate-xlsx")?.closest(".data-card")||null;
 const titles=[...root.querySelectorAll(".section-title")],examTitle=titles.find(x=>x.textContent.includes("Available examinations for student assignment")),submissionTitle=titles.find(x=>x.textContent.includes("Submitted answer sheets"));
 const monitoring=[...root.querySelectorAll(".data-card")].find(x=>x.querySelector("h2")?.textContent.includes("Remote examination monitoring"));
 const examNodes=[];let node=examTitle;if(node){examNodes.push(node);node=node.nextElementSibling;while(node&&node!==submissionTitle){const next=node.nextElementSibling;examNodes.push(node);node=next;}}
 const submissionNodes=[];if(submissionTitle){submissionNodes.push(submissionTitle);node=submissionTitle.nextElementSibling;while(node&&node!==monitoring&&!node.classList.contains("notice")){const next=node.nextElementSibling;submissionNodes.push(node);node=next;}}
 const notice=[...root.querySelectorAll(".notice")].at(-1);
 const {data:candidates,error:candidateError}=await db.from("profiles").select("id,full_name,candidate_id,email,bsg_uid,section,candidate_level,created_at").eq("role","student").eq("section",currentProfile.section).order("created_at",{ascending:false}).limit(250);
 const candidateRegister=document.createElement("section");candidateRegister.className="data-card";candidateRegister.innerHTML='<div class="section-title"><h2>Student Login Register</h2><span class="portal-mark">'+(candidates||[]).length+' ACCOUNTS</span></div><p class="muted tiny">Permanent register saved in the portal database. The initial password is the student BSG UID. Keep this information confidential.</p>'+(candidateError?'<p class="error">'+esc(candidateError.message)+'</p>':(candidates||[]).length?'<div class="table-wrap"><table><thead><tr><th>Student Login ID</th><th>Student Name</th><th>Initial Password (BSG UID)</th><th>Section</th><th>Level</th><th>Created</th></tr></thead><tbody>'+(candidates||[]).map(p=>'<tr><td><b>'+esc(p.candidate_id||"—")+'</b></td><td>'+esc(p.full_name||"")+'</td><td><b>'+esc(p.bsg_uid||"Not available")+'</b></td><td>'+esc((p.section||"").toUpperCase())+'</td><td>'+esc(p.candidate_level||"")+'</td><td>'+(p.created_at?new Date(p.created_at).toLocaleDateString():"—")+'</td></tr>').join("")+'</tbody></table></div>':'<p class="muted">No student accounts are registered for your section yet.</p>');
 const profile=document.createElement("section");profile.className="data-card";profile.innerHTML='<h3>Examiner Profile</h3><div class="credential-row"><span>Full Name</span><b>'+esc(currentProfile.full_name||"")+'</b></div><div class="credential-row"><span>Examiner Login ID</span><b>'+esc(currentProfile.examiner_code||"—")+'</b></div><div class="credential-row"><span>Registered Email</span><b>'+esc(currentProfile.email||"")+'</b></div><div class="credential-row"><span>Assigned Section</span><b>'+esc((currentProfile.section||"").toUpperCase())+'</b></div><p class="muted tiny">Your assigned section controls which candidates you can register and view.</p>';
 const stats=document.createElement("div");stats.className="stats";stats.innerHTML='<div class="tile"><strong>'+(candidates||[]).length+'</strong><span>Registered Students</span></div><div class="tile"><strong>'+examNodes.filter(n=>n.classList.contains("exam-card")).length+'</strong><span>Available Examinations</span></div><div class="tile"><strong>'+submissionNodes.filter(n=>n.classList.contains("data-card")).length+'</strong><span>Submitted Scripts</span></div><div class="tile"><strong>'+esc((currentProfile.section||"").toUpperCase())+'</strong><span>Assigned Section</span></div>';
 const shell=document.createElement("div");shell.className="samagam-layout";const sidebar=document.createElement("aside");sidebar.className="samagam-sidebar";
 sidebar.innerHTML='<div class="samagam-side-brand"><span>⚜</span><div><b>BSG WORKSPACE</b><small>Examination Control</small></div></div><div class="samagam-nav-label">MAIN MENU</div>';
 const nav=document.createElement("nav");nav.className="samagam-nav";const pages=document.createElement("div");pages.className="samagam-pages";
 const items=[["overview","⌂","Overview"],["profile","♙","My Profile"],["registration","▣","Student Registration"],["candidates","▤","Student Login Register"],["exams","◷","Examination Assignment"],["scripts","▥","Submitted Answer Sheets"],["monitoring","◉","Remote Monitoring"],["attendance","✓","Patrol Attendance"]];
 const addPage=(id,title,nodes=[])=>{const page=document.createElement("section");page.className="samagam-page";page.dataset.page=id;const h=document.createElement("div");h.className="samagam-page-heading";h.innerHTML='<span class="eyebrow">BSG EXAMINATION MANAGEMENT</span><h2>'+title+'</h2>';page.appendChild(h);nodes.filter(Boolean).forEach(n=>page.appendChild(n));pages.appendChild(page)};
 items.forEach(([id,icon,title])=>{const b=document.createElement("button");b.type="button";b.dataset.page=id;b.dataset.title=title;b.innerHTML='<span class="nav-icon">'+icon+'</span><span>'+title+'</span><span class="nav-chevron">›</span>';b.addEventListener("click",()=>openAdminModule(id));nav.appendChild(b)});
 sidebar.appendChild(nav);const foot=document.createElement("div");foot.className="samagam-side-foot";foot.textContent="Section-restricted examiner access";sidebar.appendChild(foot);
 addPage("overview","Overview",[stats,notice]);addPage("profile","My Profile",[profile]);addPage("registration","Student Registration",[reg,bulk]);addPage("candidates","Student Login Register",[candidateRegister]);addPage("exams","Examination Assignment",examNodes);addPage("scripts","Submitted Answer Sheets",submissionNodes);addPage("monitoring","Remote Monitoring",[monitoring]);
 const attendanceCard=buildAttendanceCard(candidates||[]);addPage("attendance","Patrol Attendance",[attendanceCard]);
 shell.appendChild(sidebar);shell.appendChild(pages);root.replaceChildren(shell);openAdminModule("overview");applyPortalLanguage();
}

function buildAttendanceCard(candidates){
 const card=document.createElement("section");card.className="data-card attendance-card";
 const today=new Date();const localDate=new Date(today.getTime()-today.getTimezoneOffset()*60000).toISOString().slice(0,10);
 const roster=(candidates||[]).filter(p=>p.id);
 card.innerHTML='<div class="card-kicker">QUICK DIGITAL REGISTER</div><h3>Mark patrol attendance</h3><p class="muted tiny">Choose the patrol and date, then mark each member. Records are saved to the shared portal database.</p>'+
 '<form id="patrol-attendance-form"><div class="form-grid">'+
 '<label>Patrol / Company name<input name="patrol_name" required maxlength="80" placeholder="Example: Scout Patrol A"></label>'+
 '<label>Attendance date<input name="attendance_date" type="date" required value="'+localDate+'"></label>'+
 '<label class="wide">Activity / meeting note (optional)<textarea name="note" rows="2" maxlength="500" placeholder="Regular meeting, hike, service activity…"></textarea></label>'+
 '</div><div class="table-wrap"><table><thead><tr><th>Member</th><th>Student ID</th><th>Attendance</th></tr></thead><tbody>'+
 (roster.map(p=>'<tr><td>'+esc(p.full_name||"Student")+'</td><td>'+esc(p.candidate_id||"—")+'</td><td><select name="status_'+esc(p.id)+'"><option value="present">Present</option><option value="absent">Absent</option><option value="late">Late</option><option value="excused">Excused</option></select></td></tr>').join("")||'<tr><td colspan="3">No registered students are available for your assigned section.</td></tr>')+
 '</tbody></table></div><div class="action-row"><button class="primary" type="submit" '+(roster.length?'':'disabled')+'>Save attendance</button></div></form>'+
 '<div class="section-title"><h2>Recent attendance records</h2></div><div id="attendance-history"><p class="muted tiny">Loading saved records…</p></div>';
 const form=card.querySelector("#patrol-attendance-form");
 form.addEventListener("submit",async e=>{
  e.preventDefault();const fd=new FormData(form);const patrol=String(fd.get("patrol_name")||"").trim();const date=String(fd.get("attendance_date")||"");
  if(!patrol||!date)return toast("Enter the patrol name and attendance date.");
  const button=form.querySelector('button[type="submit"]');button.disabled=true;button.textContent="Saving attendance…";
  const sessionPayload={section:currentProfile.section,patrol_name:patrol,attendance_date:date,note:String(fd.get("note")||"").trim(),marked_by:currentProfile.id};
  const {data:session,error:sessionError}=await db.from("attendance_sessions").upsert(sessionPayload,{onConflict:"section,patrol_name,attendance_date"}).select("id").single();
  if(sessionError){button.disabled=false;button.textContent="Save attendance";return toast(sessionError.message);}
  const records=roster.map(p=>({session_id:session.id,student_id:p.id,attendance_status:String(fd.get("status_"+p.id)||"present")}));
  const {error:recordError}=await db.from("attendance_records").upsert(records,{onConflict:"session_id,student_id"});
  button.disabled=false;button.textContent="Save attendance";
  if(recordError)return toast(recordError.message);
  toast("Attendance saved successfully.");await loadAttendanceHistory(card);
 });
 loadAttendanceHistory(card);return card;
}
async function loadAttendanceHistory(card){
 const host=card.querySelector("#attendance-history");if(!host)return;
 const {data,error}=await db.from("attendance_sessions").select("id,patrol_name,attendance_date,note,attendance_records(attendance_status)").eq("section",currentProfile.section).order("attendance_date",{ascending:false}).limit(10);
 if(error){host.innerHTML='<p class="error">'+esc(error.message)+'</p>';return;}
 host.innerHTML=(data||[]).map(s=>{const counts={present:0,absent:0,late:0,excused:0};(s.attendance_records||[]).forEach(r=>counts[r.attendance_status]=(counts[r.attendance_status]||0)+1);return '<div class="event-row"><b>'+esc(s.patrol_name)+'</b><span>'+esc(s.attendance_date)+'</span><small>Present '+counts.present+' · Absent '+counts.absent+' · Late '+counts.late+' · Excused '+counts.excused+'</small></div>'}).join("")||'<p class="muted tiny">No attendance records saved yet.</p>';
}

async function saveMark(id){const marks=Number($("mark-"+id).value);if(!Number.isFinite(marks)||marks<0)return toast("Invalid mark.");const {error}=await db.from("answers").update({marks_awarded:marks}).eq("id",id);toast(error?error.message:"Marks saved")}
async function publishResult(id){const {data:ans,error}=await db.from("answers").select("marks_awarded,auto_marks").eq("submission_id",id);if(error)return toast(error.message);const total=(ans||[]).reduce((n,a)=>n+Number(a.marks_awarded??a.auto_marks??0),0);const {error:e}=await db.from("submissions").update({status:"published",marks_awarded:total,published_at:new Date().toISOString()}).eq("id",id);toast(e?e.message:"Result published: "+total+" marks")}
async function publishResults(examId){
 if(currentRole!=="admin")return toast("Only the Super Admin can publish results.");
 const {count,error}=await db.from("submissions").select("*",{count:"exact",head:true}).eq("exam_id",examId);
 if(error)return toast(error.message);
 if(!count)return toast("No student submissions are available for this examination.");
 if(!confirm("Publish automatically evaluated results for "+count+" student(s)? Students will then see their marks and result category."))return;
 const {error:up}=await db.from("submissions").update({status:"published",published_at:new Date().toISOString()}).eq("exam_id",examId);
 if(up)return toast(up.message);
 toast("Results published for "+count+" student(s).");
 await renderDashboard();
}
async function exportResults(examId,format){const {data:subs,error}=await db.from("submissions").select("*,answers(*,questions(question_text,marks,position))").eq("exam_id",examId).order("submitted_at");if(error)return toast(error.message);const ids=[...new Set((subs||[]).map(s=>s.student_id))];const {data:profiles}=ids.length?await db.from("profiles").select("id,full_name,email").in("id",ids):{data:[]};const map=Object.fromEntries((profiles||[]).map(p=>[p.id,p]));const rows=(subs||[]).map(s=>{const p=map[s.student_id]||{};const row={"Student Name":p.full_name||"","Email":p.email||"","Exam ID":examId,"Submitted At":s.submitted_at,"Status":s.status};for(const a of (s.answers||[]).sort((a,b)=>(a.questions?.position||0)-(b.questions?.position||0))){row["Q: "+(a.questions?.question_text||a.question_id)]=a.marks_awarded??a.auto_marks??0}row["Total Marks"]=s.marks_awarded??"";return row});if(format==="pdf"){const w=window.open("","_blank");if(!w)return toast("Allow pop-ups to print results.");const cols=Object.keys(rows[0]||{"No submissions":""});w.document.write("<html><head><title>CBT Results</title><style>body{font:12px Arial;padding:20px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:6px;text-align:left}</style></head><body><h2>BSG CBT Examination Results</h2><table><thead><tr>"+cols.map(c=>"<th>"+esc(c)+"</th>").join("")+"</tr></thead><tbody>"+rows.map(r=>"<tr>"+cols.map(c=>"<td>"+esc(r[c])+"</td>").join("")+"</tr>").join("")+"</tbody></table><script>window.print()<\/script></body></html>");w.document.close();return}if(format==="xlsx"&&window.XLSX){const ws=XLSX.utils.json_to_sheet(rows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,"Results");XLSX.writeFile(wb,"BSG-CBT-Results.xlsx");return}const cols=Object.keys(rows[0]||{"No submissions":""});const csv=[cols,...rows.map(r=>cols.map(c=>r[c]))].map(r=>r.map(v=>'"'+String(v??"").replace(/"/g,'""')+'"').join(",")).join("\r\n");const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));a.download="BSG-CBT-Results.csv";a.click();URL.revokeObjectURL(a.href)}
(async()=>{if(!ready)return;const {data:{session}}=await db.auth.getSession();if(session)await loadDashboard()})();

/* Missing examiner actions completed in this revision. */
async function createExam(e){
  e.preventDefault();
  const fd=new FormData(e.currentTarget);
  const level=String(fd.get("level")||"").trim();
  const title=String(fd.get("exam_name")||"").trim();
  const total_marks=Number(fd.get("total_marks"));
  const duration_minutes=Number(fd.get("duration_minutes"));
  const toIso=v=>v?new Date(v).toISOString():null;
  const starts_at=toIso(fd.get("starts_at"));
  const ends_at=toIso(fd.get("ends_at"));
  if(!title){toast("Enter an examination name.");return}
  if(!["Pravesh","Pratham Sopan","Pravesh + Pratham Sopan","Dwitiya Sopan"].includes(level)){toast("Select a valid examination level.");return}
  if(!Number.isInteger(total_marks)||total_marks<=0){toast("Enter a valid whole-number maximum mark.");return}
  if(!Number.isInteger(duration_minutes)||duration_minutes<=0){toast("Enter a valid examination duration in minutes.");return}
  if(starts_at&&ends_at&&new Date(ends_at)<=new Date(starts_at)){toast("End date/time must be after the start date/time.");return}
  const {data,error}=await db.from("exams").insert({title,level,total_marks,duration_minutes,starts_at,ends_at,instructions:String(fd.get("instructions")||""),status:"draft",created_by:currentProfile.id}).select("id").single();
  if(error){toast(error.message);return}
  toast("“"+title+"” draft created. Add as many questions as required; marks must add up to "+total_marks+".");
  await renderDashboard();
}
async function addQuestion(examId){
  const {data:exam,error:ee}=await db.from("exams").select("id,title,status").eq("id",examId).single();
  if(ee||!exam)return toast(ee?.message||"Examination not found.");
  if(exam.status!=="draft")return toast("Questions can only be changed while the examination is a draft.");
  const {count,error:ce}=await db.from("questions").select("id",{count:"exact",head:true}).eq("exam_id",examId);
  if(ce)return toast(ce.message);
  const nextNumber=(count||0)+1;
  document.getElementById("question-editor-modal")?.remove();
  const modal=document.createElement("div");modal.id="question-editor-modal";modal.className="portal-modal";
  modal.innerHTML='<div class="portal-modal-card" role="dialog" aria-modal="true" aria-labelledby="question-editor-title"><div class="portal-modal-head"><div><span class="eyebrow">QUESTION PAPER STUDIO</span><h2 id="question-editor-title">Add MCQ & Answer Key</h2><p class="muted tiny">'+esc(exam.title)+' · Question '+nextNumber+' · Set marks below</p></div><button type="button" class="secondary" id="question-editor-close" aria-label="Close">✕</button></div><form id="question-editor-form"><label>Question text<textarea name="question_text" rows="3" required maxlength="1500" placeholder="Type the complete question here"></textarea></label><div class="question-editor-options"><label>Option A<input name="option_a" required maxlength="500" placeholder="Enter option A"></label><label>Option B<input name="option_b" required maxlength="500" placeholder="Enter option B"></label><label>Option C<input name="option_c" required maxlength="500" placeholder="Enter option C"></label><label>Option D<input name="option_d" required maxlength="500" placeholder="Enter option D"></label></div><label>Marks for this question<input name="marks" type="number" min="1" max="100" step="1" value="2" required></label><fieldset class="question-editor-key"><legend>Select the correct answer</legend><label><input type="radio" name="correct" value="A" required> A</label><label><input type="radio" name="correct" value="B"> B</label><label><input type="radio" name="correct" value="C"> C</label><label><input type="radio" name="correct" value="D"> D</label></fieldset><div class="action-row"><button type="button" class="secondary" id="question-editor-cancel">Cancel</button><button type="submit" class="primary">Save Question & Answer Key</button></div><p class="muted tiny">The answer key is stored separately and is never shown to candidates.</p></form></div>';
  document.body.appendChild(modal);
  const close=()=>modal.remove();
  modal.addEventListener("click",e=>{if(e.target===modal)close()});
  modal.querySelector("#question-editor-close").addEventListener("click",close);
  modal.querySelector("#question-editor-cancel").addEventListener("click",close);
  const form=modal.querySelector("#question-editor-form");
  form.addEventListener("submit",async e=>{
    e.preventDefault();const fd=new FormData(form);
    const questionText=String(fd.get("question_text")||"").trim();
    const options=["a","b","c","d"].map(k=>String(fd.get("option_"+k)||"").trim());
    const key=String(fd.get("correct")||"");
    if(!questionText||options.some(x=>!x)||new Set(options.map(x=>x.toLocaleLowerCase())).size!==4)return toast("Enter the question and four different options.");
    const marks=Number(fd.get("marks"));
    if(!Number.isInteger(marks)||marks<1||marks>100)return toast("Enter whole-number marks from 1 to 100.");
    if(!["A","B","C","D"].includes(key))return toast("Select the correct answer.");
    const submit=form.querySelector('button[type="submit"]');submit.disabled=true;submit.textContent="Saving securely…";
    const {data:q,error:ie}=await db.from("questions").insert({exam_id:examId,question_text:questionText,question_type:"mcq",marks,options,position:nextNumber}).select("id").single();
    if(ie){submit.disabled=false;submit.textContent="Save Question & Answer Key";return toast(ie.message)}
    const {error:ke}=await db.rpc("set_question_key",{p_question_id:q.id,p_correct_answer:options["ABCD".indexOf(key)],p_accepted_answers:[]});
    if(ke){await db.from("questions").delete().eq("id",q.id);submit.disabled=false;submit.textContent="Save Question & Answer Key";return toast("Answer key could not be saved. The question was rolled back: "+ke.message)}
    close();toast("Question "+((count||0)+1)+" and its private answer key were saved.");await renderDashboard();
  });
  form.querySelector("textarea").focus();
}

let proctorListenersBound=false;
const proctorLastEvent={};
async function logProctorEvent(eventType,details={}){
 const session=activeExam;if(!session||currentRole!=="student"||!currentProfile)return;
 const now=Date.now();if(now-(proctorLastEvent[eventType]||0)<2500)return;proctorLastEvent[eventType]=now;
 session.incidentCount=(session.incidentCount||0)+1;
 const {error}=await db.from("proctoring_events").insert({student_id:currentProfile.id,exam_id:session.exam.id,event_type:eventType,event_details:details});
 if(error)console.warn("Monitoring event could not be saved",error.message);
 const warning=$("proctor-warning");if(warning&&activeExam===session)warning.textContent="Monitoring alert "+session.incidentCount+": "+eventType.replaceAll("_"," ")+" recorded. Please remain on the examination page.";
}
function bindRemoteExamMonitoring(){
 if(proctorListenersBound)return;proctorListenersBound=true;
 document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden")logProctorEvent("tab_hidden",{visibility:document.visibilityState})});
 window.addEventListener("blur",()=>logProctorEvent("window_blur",{reason:"browser window lost focus"}));
 document.addEventListener("fullscreenchange",()=>{if(activeExam&&!document.fullscreenElement)logProctorEvent("fullscreen_exit",{reason:"full-screen mode exited"})});
 document.addEventListener("copy",e=>{if(activeExam){e.preventDefault();logProctorEvent("copy_attempt",{surface:"exam page"})}});
 document.addEventListener("paste",e=>{if(activeExam){e.preventDefault();logProctorEvent("paste_attempt",{surface:"exam page"})}});
 document.addEventListener("contextmenu",e=>{if(activeExam){e.preventDefault();logProctorEvent("context_menu",{surface:"exam page"})}});
}
let parsedQuestionImport=null;
function parseQuestionPaperText(raw){
 const lines=String(raw||"").replace(/\r/g,"").split("\n");const questions=[];let current=null,activeOption=null;
 const qStart=/^\s*(?:Q(?:uestion)?\s*)?(\d{1,4})\s*[.)]\s*(.*)$/i,optStart=/^\s*\(?([A-D])\)?\s*[\).:\-]\s*(.+)$/i;
 for(const line of lines){const t=line.trim();if(!t)continue;const qm=t.match(qStart);if(qm){if(current)questions.push(current);current={number:Number(qm[1]),text:qm[2].trim(),options:{}};activeOption=null;continue}
 const om=t.match(optStart);if(om&&current){const letter=om[1].toUpperCase();current.options[letter]=om[2].trim();activeOption=letter;continue}
 if(current){if(activeOption)current.options[activeOption]+=" "+t;else current.text+=(current.text?" ":"")+t}}
 if(current)questions.push(current);return questions;
}
function parseAnswerSheet(raw){
 const map={},text=String(raw||"").replace(/\r/g,"\n"),re=/(?:^|[\n,;])\s*(?:Q(?:uestion)?\s*)?(\d{1,4})\s*[.)\-: ]\s*\(?([A-D])\)?(?=\s*(?:[,;\n]|$))/gi;
 let m;while((m=re.exec(text))!==null)map[Number(m[1])]=m[2].toUpperCase();return map;
}
function renderImportPreview(parsed){
 const box=$("import-preview"),status=$("import-status"),save=$("save-import-btn");if(!box||!status||!save)return;
 status.textContent="Detected "+parsed.questions.length+" questions and "+Object.keys(parsed.answers).length+" answer-key entries.";
 box.innerHTML='<div class="import-summary"><b>'+parsed.questions.length+' questions</b><span>'+Object.keys(parsed.answers).length+' answer keys</span><span>'+(parsed.errors.length?parsed.errors.length+" issue(s)":"No structural issues detected")+'</span></div>'+(parsed.errors.length?'<ul class="import-errors">'+parsed.errors.map(x=>'<li>'+esc(x)+'</li>').join("")+'</ul>':'')+'<div class="table-wrap"><table class="import-table"><thead><tr><th>No.</th><th>Question</th><th>Options</th><th>Key</th><th>Check</th></tr></thead><tbody>'+parsed.questions.map(q=>{const opts=["A","B","C","D"].map(k=>q.options[k]||""),key=parsed.answers[q.number]||"",valid=opts.every(Boolean)&&new Set(opts).size===4&&!!key&&!!opts["ABCD".indexOf(key)];return '<tr><td>'+q.number+'</td><td>'+esc(q.text)+'</td><td>'+opts.map((o,i)=>'<div><b>'+"ABCD"[i]+'.</b> '+esc(o)+'</div>').join("")+'</td><td><b>'+esc(key||"Missing")+'</b></td><td>'+(valid?'<span class="import-good">Ready</span>':'<span class="import-bad">Check</span>')+'</td></tr>'}).join("")+'</tbody></table></div>';
 save.disabled=parsed.errors.length>0||parsed.questions.length===0||Object.keys(parsed.answers).length!==parsed.questions.length;
}
function validateQuestionImport(questionText,answerText){
 const questions=parseQuestionPaperText(questionText),answers=parseAnswerSheet(answerText),errors=[],nums=new Set();
 if(!questions.length)errors.push("At least one numbered question is required.");
 if(questions.length>0){for(let n=1;n<=questions.length;n++)if(!questions.some(q=>q.number===n))errors.push("Question number "+n+" is missing.");}
 for(const q of questions){if(nums.has(q.number))errors.push("Duplicate question number "+q.number+".");nums.add(q.number);if(!q.text)errors.push("Question "+q.number+" has no question text.");
 const opts=["A","B","C","D"].map(k=>q.options[k]||"");if(opts.some(x=>!x))errors.push("Question "+q.number+" must have four options labelled A, B, C and D.");if(new Set(opts).size!==4)errors.push("Question "+q.number+" has duplicate or empty options.");if(!answers[q.number])errors.push("Answer key missing for question "+q.number+".");if(answers[q.number]&&!q.options[answers[q.number]])errors.push("Answer key "+answers[q.number]+" does not match an option in question "+q.number+".")}
 for(const n of Object.keys(answers))if(!nums.has(Number(n)))errors.push("Answer sheet contains question "+n+" which is not in the paper.");
 return {questions,answers,errors};
}
async function loadExternalScript(src,globalName){
 if(window[globalName])return window[globalName];await new Promise((resolve,reject)=>{const s=document.createElement("script");s.src=src;s.onload=resolve;s.onerror=()=>reject(new Error("Could not load PDF extraction library. Check your internet connection and try again."));document.head.appendChild(s)});
 if(!window[globalName])throw new Error("PDF extraction library did not initialise.");return window[globalName];
}
async function extractPdfText(file){
 const status=$("import-status");status.textContent="Reading PDF pages…";const pdfjs=await loadExternalScript("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js","pdfjsLib");
 pdfjs.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";const pdf=await pdfjs.getDocument({data:await file.arrayBuffer()}).promise;let all=[],ocr=null;
 for(let pageNo=1;pageNo<=pdf.numPages;pageNo++){status.textContent="Extracting PDF page "+pageNo+" of "+pdf.numPages+"…";const page=await pdf.getPage(pageNo),content=await page.getTextContent();let lines=[],line="",lastY=null;for(const item of content.items){const y=Math.round(item.transform?.[5]||0);if(lastY!==null&&Math.abs(y-lastY)>3){lines.push(line);line=""}line+=(item.str||"")+" ";lastY=y}if(line)lines.push(line);let text=lines.join("\n");
 if(text.trim().length<30){if(!ocr)ocr=await loadExternalScript("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js","Tesseract");const viewport=page.getViewport({scale:1.7}),canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");canvas.width=viewport.width;canvas.height=viewport.height;await page.render({canvasContext:ctx,viewport}).promise;text=(await ocr.recognize(canvas,"eng")).data.text||""}all.push(text)}
 return all.join("\n");
}
async function previewQuestionImport(){
 try{const file=$("import-paper-pdf")?.files?.[0];if(file){if(file.type!=="application/pdf"&&!file.name.toLowerCase().endsWith(".pdf"))throw new Error("Please choose a PDF file.");if(file.size>20*1024*1024)throw new Error("PDF must be 20 MB or smaller.");$("import-paper-text").value=await extractPdfText(file)}
 const answerFile=$("import-answer-pdf")?.files?.[0];if(answerFile){if(answerFile.type!=="application/pdf"&&!answerFile.name.toLowerCase().endsWith(".pdf"))throw new Error("Please choose a PDF answer key.");if(answerFile.size>20*1024*1024)throw new Error("Answer-key PDF must be 20 MB or smaller.");$("import-answer-text").value=await extractPdfText(answerFile)}
 const parsed=validateQuestionImport($("import-paper-text").value,$("import-answer-text").value);parsedQuestionImport=parsed;renderImportPreview(parsed);toast(parsed.errors.length?"Please correct the flagged questions and answer-key entries.":parsed.questions.length+" questions and matching answer keys are ready for review.")
 }catch(e){toast(e.message||"Could not read the question paper.");$("import-status").textContent=e.message||"Import failed."}
}
async function saveQuestionImport(){
 const examId=$("import-exam-select").value,parsed=parsedQuestionImport;if(!examId)return toast("Select a draft examination first.");if(!parsed||parsed.errors.length||!parsed.questions.length||Object.keys(parsed.answers).length!==parsed.questions.length)return toast("Check and preview a complete question paper and answer key first.");
 const marksPerQuestion=Number($("import-question-marks")?.value||2);if(!Number.isInteger(marksPerQuestion)||marksPerQuestion<1||marksPerQuestion>100)return toast("Enter whole-number marks from 1 to 100 for imported questions.");
 const {data:exam,error:ee}=await db.from("exams").select("id,status,created_by").eq("id",examId).single();if(ee||!exam)return toast(ee?.message||"Examination not found.");if(exam.status!=="draft"||exam.created_by!==currentProfile.id)return toast("Only your own draft examinations can receive imported questions.");
 const {count,error:ce}=await db.from("questions").select("id",{count:"exact",head:true}).eq("exam_id",examId);if(ce)return toast(ce.message);if((count||0)>0)return toast("This examination already contains questions. Create a fresh draft to import the complete paper safely.");
 const btn=$("save-import-btn");btn.disabled=true;btn.textContent="Saving questions and answer keys…";const inserted=[];
 try{for(const q of parsed.questions){const options=["A","B","C","D"].map(k=>q.options[k]);const {data:row,error:ie}=await db.from("questions").insert({exam_id:examId,question_text:q.text,question_type:"mcq",marks:marksPerQuestion,options,position:q.number}).select("id").single();if(ie)throw ie;inserted.push(row.id);
 const correct=options["ABCD".indexOf(parsed.answers[q.number])];const {error:ke}=await db.rpc("set_question_key",{p_question_id:row.id,p_correct_answer:correct,p_accepted_answers:[]});if(ke)throw ke}
 toast("Imported "+parsed.questions.length+" MCQs and matching answer keys. Paper remains in draft for final review.");parsedQuestionImport=null;$("import-paper-text").value="";$("import-answer-text").value="";$("import-paper-pdf").value="";$("import-answer-pdf").value="";$("import-preview").innerHTML="";$("import-status").textContent="Import complete. Review the draft before publishing.";await renderDashboard()
 }catch(e){if(inserted.length)await db.from("questions").delete().in("id",inserted);toast("Import stopped; inserted rows were rolled back where permitted. "+(e.message||"Unknown error"));btn.disabled=false}
 finally{btn.textContent="Save Questions & Answer Key"}
}

async function assignExam(examId){
  const {data:exam,error:examError}=await db.from("exams").select("id,title,level").eq("id",examId).single();
  if(examError||!exam)return toast(examError?.message||"Examination not found.");
  let query=db.from("profiles").select("id,full_name,candidate_id,candidate_level,section").eq("role","student").eq("candidate_level",exam.level).order("full_name");
  if(currentRole==="examiner"&&currentProfile.section)query=query.eq("section",currentProfile.section);
  const [{data:candidates,error:pe},{data:assigned,error:ae}]=await Promise.all([
    query.limit(500),
    db.from("exam_assignments").select("student_id").eq("exam_id",examId)
  ]);
  if(pe||ae)return toast((pe||ae).message);
  const already=new Set((assigned||[]).map(x=>x.student_id));
  const eligible=(candidates||[]).filter(p=>!already.has(p.id));
  if(!eligible.length)return toast("No unassigned students are available for this examination level.");
  document.getElementById("assignment-modal")?.remove();
  const modal=document.createElement("div");modal.id="assignment-modal";modal.className="portal-modal";
  modal.innerHTML='<div class="portal-modal-card" role="dialog" aria-modal="true" aria-labelledby="assignment-title"><div class="portal-modal-head"><div><span class="eyebrow">STUDENT ASSIGNMENT</span><h2 id="assignment-title">Assign examination</h2><p class="muted tiny">'+esc(exam.title)+' · '+esc(exam.level)+'</p></div><button type="button" class="secondary" id="assignment-close" aria-label="Close">✕</button></div><form id="assignment-form"><label>Select student<select name="student_id" required><option value="">Choose a student</option>'+eligible.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.candidate_id||"No ID")+' — '+esc(p.full_name||"Student")+' ('+esc((p.section||"").toUpperCase())+')</option>').join("")+'</select></label><p class="muted tiny">'+eligible.length+' eligible student(s). Only students in the matching examination level'+(currentRole==="examiner"&&currentProfile.section?" and your assigned section":"")+' are shown. Already assigned candidates are hidden.</p><div class="action-row"><button type="button" class="secondary" id="assignment-cancel">Cancel</button><button type="submit" class="primary">Assign Student</button></div></form></div>';
  document.body.appendChild(modal);
  const close=()=>modal.remove();modal.addEventListener("click",e=>{if(e.target===modal)close()});
  modal.querySelector("#assignment-close").addEventListener("click",close);modal.querySelector("#assignment-cancel").addEventListener("click",close);
  modal.querySelector("#assignment-form").addEventListener("submit",async e=>{
    e.preventDefault();const studentId=new FormData(e.currentTarget).get("student_id");const student=eligible.find(p=>p.id===studentId);if(!student)return toast("Select a valid student.");
    const button=e.currentTarget.querySelector('button[type="submit"]');button.disabled=true;button.textContent="Assigning…";
    const {error}=await db.from("exam_assignments").insert({exam_id:examId,student_id:student.id});
    if(error){button.disabled=false;button.textContent="Assign Student";return toast(error.code==="23505"?"This student is already assigned.":error.message)}
    close();toast("Assigned to "+student.full_name+" ("+student.candidate_id+").");await renderDashboard();
  });
}
async function setExamStatus(examId,nextStatus){
  if(!["published","closed"].includes(nextStatus))return;
  const {data:exam,error}=await db.from("exams").select("*").eq("id",examId).single();
  if(error||!exam)return toast(error?.message||"Examination not found.");
  if(nextStatus==="published"){
    const {data:qs,error:qe}=await db.from("questions").select("id,marks,question_type").eq("exam_id",examId);
    if(qe)return toast(qe.message);
    if(currentRole!=="admin")return toast("Only Super Admin can publish or close an examination.");
    const {data:validation,error:validationError}=await db.rpc("validate_exam_paper",{p_exam_id:examId});
    if(validationError)return toast("Paper validation failed: "+validationError.message);
    if(!validation?.is_valid)return toast("Paper is not ready. Questions: "+(validation?.question_count||0)+", answer keys: "+(validation?.answer_key_count||0)+", calculated marks: "+(validation?.total_marks||0)+", configured marks: "+exam.total_marks+". Check missing keys, question types and marks.");
    if(exam.starts_at&&exam.ends_at&&new Date(exam.ends_at)<=new Date(exam.starts_at))return toast("Correct the examination schedule first.");
    /* MCQ keys are written securely at question creation; never overwrite them during publication. */
    if(!confirm("Open this examination for assigned students? Once opened, question edits are locked."))return;
  }else if(!confirm("Close this examination now? Students will no longer be able to start or submit after the server deadline."))return;
  const {error:up}=await db.from("exams").update({status:nextStatus}).eq("id",examId);
  if(up)return toast(up.message);
  toast(nextStatus==="published"?"Examination opened.":"Examination closed.");
  await renderDashboard();
}

/* Dedicated staff sign-in routes; student landing remains the public home. */
function showStaffPortal(){
 $("welcome").classList.add("hidden");$("auth").classList.add("hidden");$("dashboard").classList.add("hidden");
 $("staff-hub").classList.remove("hidden");
}

let homepageSlides=[],homepageSlideIndex=0,homepageSlideTimer=null;
// The homepage combines OYMS 2.0 shared slides with slides uploaded in this CBT portal.
function renderHomepageSlide(index){
 const slides=homepageSlides;
 const banner=$("welcome")?.querySelector(".welcome-banner");
 if(!banner)return;
 const title=banner.querySelector(".welcome-copy h1"),desc=banner.querySelector(".welcome-copy p"),cta=banner.querySelector(".hero-action"),img=$("hero-slide-image"),dots=$("hero-dots");
 if(!slides.length){
  homepageSlideIndex=0;
  if(img){img.removeAttribute("src");img.classList.add("hidden");img.onerror=null}
  banner.classList.remove("has-slide");
  if(title)title.innerHTML='Excellence through<br><em>knowledge.</em>';
  if(desc)desc.textContent="One integrated Learning Management System for Scout and Guide learning resources, skill development and Computer-Based Tests (CBT).";
  if(cta){cta.hidden=false;cta.textContent="Student Examination Login →";cta.onclick=()=>{location.hash="#/login/student"}}
  if(dots)dots.replaceChildren();
  return;
 }
 homepageSlideIndex=((index%slides.length)+slides.length)%slides.length;
 const slide=slides[homepageSlideIndex];
 if(title)title.textContent=slide.title||"";
 if(desc)desc.textContent=slide.subtitle||"";
 if(cta){cta.hidden=!slide.cta_url;cta.textContent=(slide.cta_label||"Explore")+" →";cta.onclick=()=>{const target=String(slide.cta_url||"");if(target.startsWith("#"))location.hash=target.slice(1);else if(/^https?:\/\//i.test(target))window.open(target,"_blank","noopener,noreferrer")}}
 if(img){
  img.onerror=()=>{img.classList.add("hidden");banner.classList.remove("has-slide");console.warn("Homepage slide image failed to load:",slide.id)};
  const hasImage=!!(slide.image_url&&/^https?:\/\//i.test(slide.image_url));
  if(hasImage){img.src=slide.image_url;img.classList.remove("hidden");banner.classList.add("has-slide")}
  else{img.removeAttribute("src");img.classList.add("hidden");banner.classList.remove("has-slide")}
 }
 if(dots){dots.replaceChildren();slides.forEach((_,i)=>{const d=document.createElement("button");d.type="button";d.className=i===homepageSlideIndex?"active":"";d.setAttribute("aria-label","Go to slide "+(i+1));d.addEventListener("click",()=>{renderHomepageSlide(i);restartHomepageSlideTimer()});dots.appendChild(d)})}
}
function restartHomepageSlideTimer(){if(homepageSlideTimer)clearInterval(homepageSlideTimer);homepageSlideTimer=setInterval(()=>renderHomepageSlide(homepageSlideIndex+1),7000)}
async function loadHomepageSlides(){
 let sharedSlides=[],localSlides=[];
 try{
  const oyms=window.supabase.createClient("https://ohfbxmiwioqlxhqdaxgb.supabase.co","sb_publishable_cx2X9ZXFrFwbNwvdwevp1g_b8bNInoQ",{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const {data,error}=await oyms.from("oyms_homepage_slides").select("id,title,caption,destination_url,media_path,media_type,sort_order").eq("is_published",true).eq("show_in_cbt",true).order("sort_order",{ascending:true});
  if(error)throw error;
  sharedSlides=(data||[]).filter(x=>String(x.media_type||"").startsWith("image/")).map(x=>({
   id:"oyms-"+x.id,title:x.title,subtitle:x.caption,
   image_url:oyms.storage.from("oyms-homepage-slides").getPublicUrl(x.media_path).data.publicUrl,
   cta_label:"Explore",cta_url:x.destination_url||"",display_order:Number(x.sort_order)||0,source:"OYMS 2.0"
  }));
 }catch(e){console.warn("Shared OYMS 2.0 CBT slides are temporarily unavailable:",e.message)}
 try{
  if(db){
   const {data,error}=await db.from("homepage_slides").select("id,title,subtitle,image_url,cta_label,cta_url,display_order,is_active").eq("is_active",true).order("display_order",{ascending:true}).order("created_at",{ascending:true});
   if(error)throw error;
   localSlides=(data||[]).map(x=>({...x,id:"cbt-"+x.id,source:"CBT & LMS"}));
  }
 }catch(e){console.warn("CBT & LMS local slides are temporarily unavailable:",e.message)}
 homepageSlides=[...sharedSlides,...localSlides];
 const gallery=document.getElementById("cbtGalleryGrid");
 if(gallery){gallery.replaceChildren();if(!homepageSlides.length){const note=document.createElement("p");note.className="muted tiny";note.textContent="Publish a slide in OYMS 2.0 with “Also show this slide in CBT” enabled, or upload a slide in the CBT Super Admin workspace.";gallery.append(note);}else homepageSlides.forEach((slide,i)=>{const card=document.createElement("article");card.className="cbt-gallery-card";const photo=document.createElement("img");photo.src=slide.image_url;photo.alt=slide.title||"SANKALP activity slide";photo.loading="lazy";const caption=document.createElement("b");caption.textContent=(slide.title||("Slide "+(i+1)))+" · "+(slide.source||"SANKALP");card.append(photo,caption);gallery.append(card);});}
 renderHomepageSlide(0);
 if(homepageSlideTimer)clearInterval(homepageSlideTimer);
 if(homepageSlides.length>1)restartHomepageSlideTimer();
}
// Refresh the shared OYMS 2.0 slide feed periodically so edits, publishing and
// the "Also show this slide in CBT" choice reach an already-open CBT page.
let oymsSlideSyncTimer=null;
function startOymsSlideSync(){
 if(oymsSlideSyncTimer)clearInterval(oymsSlideSyncTimer);
 oymsSlideSyncTimer=setInterval(()=>{
  if(document.visibilityState==="visible")loadHomepageSlides();
 },30000);
 document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="visible")loadHomepageSlides();
 });
}
function buildHomepageSlideManager(){
 const card=document.createElement("section");card.className="data-card slide-manager";
 card.innerHTML='<div class="card-kicker">PUBLIC HOMEPAGE · SUPER ADMIN</div><h3>Manage homepage slideshow</h3><p class="muted tiny">Upload a JPG, PNG or WebP image (maximum 5 MB). Slides rotate every 7 seconds.</p><form id="homepage-slide-form" class="form-grid"><label>Slide title<input name="title" required maxlength="100"></label><label>Button label<input name="cta_label" maxlength="32" value="Explore"></label><label class="wide">Short description<textarea name="subtitle" maxlength="280" rows="2" required></textarea></label><label class="wide">Upload slide image<input name="slide_image" type="file" accept="image/jpeg,image/png,image/webp" required></label><label>Button destination<input name="cta_url" value="#/login/student" required></label><label>Display order<input name="display_order" type="number" min="0" step="1" value="0"></label><div class="wide"><button class="primary" type="submit">Upload and publish slide</button></div></form><div id="homepage-slide-feedback" class="muted tiny" aria-live="polite"></div><div class="section-title"><h2>Saved slides</h2></div><div id="homepage-slide-list" class="homepage-slide-list">Loading slides…</div>';
 const form=card.querySelector("#homepage-slide-form"),list=card.querySelector("#homepage-slide-list"),feedback=card.querySelector("#homepage-slide-feedback");
 async function refresh(){
  const {data,error}=await db.from("homepage_slides").select("*").order("display_order",{ascending:true}).order("created_at",{ascending:true});
  if(error){list.textContent="Could not load slides: "+error.message;return}
  list.replaceChildren();if(!data?.length){list.textContent="No saved slides yet.";return}
  data.forEach(slide=>{
   const row=document.createElement("div");row.className="homepage-slide-row";
   const details=document.createElement("div");details.innerHTML="<b></b><small></small><small></small>";details.children[0].textContent=slide.title;details.children[1].textContent=slide.subtitle;details.children[2].textContent=(slide.is_active?"Published":"Hidden")+" · Order "+slide.display_order;
   const actions=document.createElement("div");actions.className="action-row";
   const toggle=document.createElement("button");toggle.type="button";toggle.className="secondary";toggle.textContent=slide.is_active?"Hide":"Publish";
   toggle.addEventListener("click",async()=>{const {error}=await db.from("homepage_slides").update({is_active:!slide.is_active}).eq("id",slide.id);if(error){feedback.textContent=error.message;return}await refresh();await loadHomepageSlides()});
   const remove=document.createElement("button");remove.type="button";remove.className="secondary";remove.textContent="Delete";
   remove.addEventListener("click",async()=>{if(!confirm("Delete this homepage slide?"))return;const {error}=await db.from("homepage_slides").delete().eq("id",slide.id);if(error){feedback.textContent=error.message;return}await refresh();await loadHomepageSlides()});
   actions.append(toggle,remove);row.append(details,actions);list.appendChild(row);
  });
 }
 form.addEventListener("submit",async e=>{
  e.preventDefault();if(currentRole!=="admin")return;
  const fd=new FormData(form),file=fd.get("slide_image");
  if(!file||!file.size){feedback.textContent="Choose an image first.";return}
  if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>5*1024*1024){feedback.textContent="Use JPG, PNG or WebP up to 5 MB.";return}
  const btn=form.querySelector("button[type=submit]");btn.disabled=true;btn.textContent="Uploading image…";
  const ext=file.type==="image/png"?"png":file.type==="image/webp"?"webp":"jpg",path="slides/"+crypto.randomUUID()+"."+ext;
  const upload=await db.storage.from("homepage-slides").upload(path,file,{contentType:file.type,upsert:false});
  if(upload.error){btn.disabled=false;btn.textContent="Upload and publish slide";feedback.textContent="Upload failed: "+upload.error.message;return}
  const {data:pub}=db.storage.from("homepage-slides").getPublicUrl(path);
  const slide={title:String(fd.get("title")||"").trim(),subtitle:String(fd.get("subtitle")||"").trim(),image_url:pub.publicUrl,cta_label:String(fd.get("cta_label")||"Explore").trim(),cta_url:String(fd.get("cta_url")||"#/login/student").trim(),display_order:Number(fd.get("display_order")||0),is_active:true,created_by:currentProfile.id};
  const {error}=await db.from("homepage_slides").insert(slide);
  if(error){await db.storage.from("homepage-slides").remove([path]);btn.disabled=false;btn.textContent="Upload and publish slide";feedback.textContent="Could not save: "+error.message;return}
  btn.disabled=false;btn.textContent="Upload and publish slide";feedback.textContent="Slide uploaded and published.";
  form.reset();form.elements.cta_label.value="Explore";form.elements.cta_url.value="#/login/student";form.elements.display_order.value="0";
  await refresh();await loadHomepageSlides();
 });
 refresh();return card;
}

function routePortal(){
 const route=location.hash.toLowerCase().replace(/\/$/,"");
 $("staff-hub").classList.add("hidden");
 if(route==="#/access"||route==="#/staff"||route==="#/staff/patrol-management"){document.body.dataset.portalRole="access";showStaffPortal()}
 else if(route==="#/staff/examiner"||route==="#/login/examiner"){document.body.dataset.portalRole="examiner";showLogin("examiner")}
 else if(route==="#/staff/super-admin"||route==="#/login/super-admin"||route==="#/login/admin"){document.body.dataset.portalRole="admin";showLogin("admin")}
 else if(route==="#/staff/unit-leader"||route==="#/login/unit-leader"){document.body.dataset.portalRole="unit_leader";showLogin("unit_leader")}
 else if(route==="#/staff/patrol-leader"||route==="#/login/patrol-leader"){document.body.dataset.portalRole="patrol_leader";showLogin("patrol_leader")}
 else if(route==="#/staff/assistant-patrol-leader"||route==="#/login/assistant-patrol-leader"){document.body.dataset.portalRole="assistant_patrol_leader";showLogin("assistant_patrol_leader")}
 else if(route==="#/student"||route==="#/login/student"){document.body.dataset.portalRole="student";showLogin("student")}
 else{document.body.dataset.portalRole="home";$("auth").classList.add("hidden");if(!$("dashboard").classList.contains("hidden"))return;$("welcome").classList.remove("hidden")}
}
window.addEventListener("hashchange",routePortal);
routePortal();
loadHomepageSlides();
startOymsSlideSync();
$("hero-prev")?.addEventListener("click",()=>{renderHomepageSlide(homepageSlideIndex-1);restartHomepageSlideTimer()});
$("hero-next")?.addEventListener("click",()=>{renderHomepageSlide(homepageSlideIndex+1);restartHomepageSlideTimer()});
if(db){
 db.auth.getSession().then(({data,error})=>{
  if(error){console.warn("Session restore:",error.message);return}
  if(data?.session?.user&&!currentProfile)loadDashboard();
 });
}

/* Examiner ID authentication and Super Admin account register refresh. */
function showLogin(role){
 $("staff-hub").classList.add("hidden");
 currentRole=role;$("welcome").classList.add("hidden");$("dashboard").classList.add("hidden");$("auth").classList.remove("hidden");
 $("auth-title").textContent=role==="admin"?"Super Admin Login":role==="examiner"?"Examiner Login":role==="student"?"Student Login":role.replaceAll("_"," ").replace(/\b\w/g,c=>c.toUpperCase())+" Login";
 $("auth-sub").textContent=role==="admin"?"Authorised portal administration access.":role==="examiner"?"Enter the unique Examiner ID issued by the Super Admin.":role==="student"?"Sign in to access your assigned examination workspace.":"Sign in with your authorised staff email and password to send student notifications.";
 $("identity-caption").textContent=role==="examiner"?"Examiner ID":role==="student"?"Seven-digit Student ID":"Registered email address";
 $("email").type=role==="examiner"||role==="student"?"text":"email";$("email").placeholder=role==="examiner"?"BSG-EXM-XXXXXXXX":role==="student"?"e.g. 1234567":"name@example.com";
 $("auth-help").textContent=role==="examiner"?"Use the Examiner ID and password issued by the Super Admin.":role==="student"?"Enter your seven-digit Student ID. Your BSG UID number is your password.":role==="admin"?"Use the existing Super Admin account credentials.":"Use the staff email and password assigned to your role.";
 $("auth-error").textContent="";
}
function withPortalTimeout(promise,label,ms=18000){
 let timer;
 return Promise.race([
  promise,
  new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(label+" timed out. Please check your connection and try again.")),ms)})
 ]).finally(()=>clearTimeout(timer));
}
let portalLoginInProgress=false;
$("login-form").addEventListener("submit",async e=>{
 e.preventDefault();e.stopImmediatePropagation();
 if(portalLoginInProgress)return;
 if(!ready){$("auth-error").textContent="Database configuration is missing. Reload after setup.";return}
 const identity=$("email").value.trim(),password=$("password").value;
 if(!identity||!password){$("auth-error").textContent="Enter your login ID/email and password.";return}
 const button=$("login-form").querySelector('button[type="submit"]');
 const original=button?.innerHTML||"Sign in securely →";
 portalLoginInProgress=true;
 if(button){button.disabled=true;button.textContent="Signing in…"}
 $("auth-error").textContent="Connecting securely to the portal…";
 try{
  if(currentRole==="examiner"||currentRole==="student"){
   const {data,error}=await withPortalTimeout(db.functions.invoke("portal-login",{body:{login_id:identity,password}}),"Login service",18000);
   if(error||!data?.session)throw new Error(data?.error||error?.message||"Invalid Student ID / Examiner ID or password.");
   const {error:setError}=await withPortalTimeout(db.auth.setSession({access_token:data.session.access_token,refresh_token:data.session.refresh_token}),"Session setup",12000);
   if(setError)throw setError;
  }else{
   const {error}=await withPortalTimeout(db.auth.signInWithPassword({email:identity,password}),"Authentication",18000);
   if(error)throw error;
  }
  $("auth-error").textContent="Login successful. Loading your dashboard…";
  await withPortalTimeout(loadDashboard(),"Dashboard loading",22000);
  if(!$("dashboard").classList.contains("hidden"))$("auth-error").textContent="";
 }catch(err){
  console.error("SANKALP portal login:",err);
  $("auth-error").textContent=err?.message||"Unable to sign in. Please try again.";
 }finally{
  portalLoginInProgress=false;
  if(button){button.disabled=false;button.innerHTML=original}
 }
},true);

async function exportAccountIds(kind){
 const role=kind==="examiner"?"examiner":"student";
 const {data,error}=await db.from("profiles").select("full_name,email,examiner_code,candidate_id,section,candidate_level,created_at").eq("role",role).order("created_at",{ascending:false});
 if(error)return toast(error.message);
 const rows=(data||[]).map(p=>kind==="examiner"?{"Examiner ID":p.examiner_code||"","Examiner Name":p.full_name||"","Section":p.section||"","Email":p.email||""}:{"Student ID":p.candidate_id||"","Student Name":p.full_name||"","Section":p.section||"","Level":p.candidate_level||"","Initial Password (BSG UID)":p.bsg_uid||"Not available"});
 if(!rows.length)return toast("No "+role+" accounts are registered yet.");
 if(window.XLSX){const ws=XLSX.utils.json_to_sheet(rows),wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,kind==="examiner"?"Examiner IDs":"Student IDs");XLSX.writeFile(wb,"BSG-"+(kind==="examiner"?"Examiner":"Student")+"-ID-Register.xlsx");}
 else{const cols=Object.keys(rows[0]),csv=[cols,...rows.map(r=>cols.map(c=>r[c]))].map(r=>r.map(v=>'"'+String(v??"").replace(/"/g,'""')+'"').join(",")).join("\r\n");const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));a.download="BSG-"+kind+"-IDs.csv";a.click();URL.revokeObjectURL(a.href);}
}
async function adminDashboard(root){
 const runAdminQuery=async(label,query)=>{
  try{const result=await withPortalTimeout(query,label,12000);return {...result,error:result?.error||null}}
  catch(error){return {data:null,count:null,error}}
 };
 const [examResult,examinerCountResult,studentCountResult,submissionCountResult,examinerListResult,candidateListResult,questionResult]=await Promise.all([
  runAdminQuery("Question paper list",db.from("exams").select("*").order("created_at",{ascending:false})),
  runAdminQuery("Examiner account count",db.from("profiles").select("*",{count:"exact",head:true}).eq("role","examiner")),
  runAdminQuery("Student account count",db.from("profiles").select("*",{count:"exact",head:true}).eq("role","student")),
  runAdminQuery("Submission count",db.from("submissions").select("*",{count:"exact",head:true})),
  runAdminQuery("Examiner register",db.from("profiles").select("id,full_name,email,examiner_code,section,created_at").eq("role","examiner").order("created_at",{ascending:false})),
  runAdminQuery("Student register",db.from("profiles").select("id,full_name,candidate_id,bsg_uid,section,candidate_level,created_at").eq("role","student").order("created_at",{ascending:false}).limit(250)),
  runAdminQuery("Question counts",db.from("questions").select("exam_id,id"))
 ]);
 const exams=examResult.data||[],examErr=examResult.error;
 const examiners=examinerCountResult.count??0,students=studentCountResult.count??0,submissions=submissionCountResult.count??0;
 const examinerRows=examinerListResult.data||[],listError=examinerListResult.error;
 const candidateRows=candidateListResult.data||[],candidateErr=candidateListResult.error;
 const questions=questionResult.data||[],questionErr=questionResult.error;
 const adminQueryIssues=[["Question papers",examErr],["Examiner count",examinerCountResult.error],["Student count",studentCountResult.error],["Submission count",submissionCountResult.error],["Examiner register",listError],["Student register",candidateErr],["Question counts",questionErr]].filter(x=>x[1]);
 const qCounts={};(questions||[]).forEach(q=>qCounts[q.exam_id]=(qCounts[q.exam_id]||0)+1);
 root.innerHTML=`<div class="stats"><div class="tile"><strong>${exams?.length||0}</strong><span>Question papers</span></div><div class="tile"><strong>${examiners||0}</strong><span>Examiner accounts</span></div><div class="tile"><strong>${students||0}</strong><span>Student accounts</span></div><div class="tile"><strong>${submissions||0}</strong><span>Submissions</span></div></div>
 <div class="admin-module-grid">
 <button type="button" class="admin-module" onclick="openAdminModule('papers')"><b>📝 Create Question Paper</b><span>Create examination and add 50 MCQs</span></button>
 <button type="button" class="admin-module" onclick="openAdminModule('examiners')"><b>🧑‍🏫 Examiner ID Creation</b><span>Create Scout and Guide examiner logins</span></button>
 <button type="button" class="admin-module" onclick="openAdminModule('credentials')"><b>🪪 Export ID Registers</b><span>Download examiner and student IDs</span></button>
 <button type="button" class="admin-module" onclick="openAdminModule('candidates')"><b>👥 Student Register</b><span>View registered Scouts and Guides</span></button>
 <button type="button" class="admin-module" onclick="openAdminModule('schedule')"><b>📅 Examination Management</b><span>Publish, close and monitor papers</span></button>
 <button type="button" class="admin-module" onclick="openAdminModule('results')"><b>📊 Results & Exports</b><span>Download result sheets and reports</span></button>
 </div>
 <section class="data-card" id="admin-examiner-create"><div class="card-kicker">ACCOUNT MANAGEMENT</div><h3>Create examiner credentials</h3><p class="muted tiny">Create separate Scout and Guide examiner accounts. The portal generates the Examiner ID.</p><form id="examiner-create-form" class="form-grid"><label>Examiner full name<input name="full_name" required placeholder="Enter full name"></label><label>Assigned section<select name="section" required><option value="">Choose section</option><option value="scout">Scout Examiner</option><option value="guide">Guide Examiner</option></select></label><label>Official email address<input name="email" type="email" required placeholder="examiner@example.com"></label><label class="wide">Temporary password<input name="password" type="password" minlength="8" required placeholder="Minimum 8 characters"></label><div class="wide"><button class="primary" type="submit">Generate Examiner ID &amp; Create Account →</button></div></form><div id="created-credentials" class="created-credentials hidden"></div></section>
 <section class="data-card" id="admin-paper-create"><div class="card-kicker">QUESTION PAPER CONTROL</div><h3>Create a new examination paper</h3><p class="muted tiny">Flexible question count. Set the maximum marks and duration for this paper. Add 50, 60, 100 or more questions.</p><form id="admin-exam-form" class="form-grid"><label class="wide">Examination name<input name="exam_name" type="text" maxlength="120" required placeholder="Example: Pravesh Annual CBT Examination 2026"></label><label>Examination level<select name="level" required><option value="">Select level</option><option>Pravesh</option><option>Pratham Sopan</option><option>Dwitiya Sopan</option></select></label><label>Maximum marks<input name="total_marks" type="number" min="1" step="1" value="100" required></label><label>Duration (minutes)<input name="duration_minutes" type="number" min="1" step="1" value="50" required></label><label>Start date and time<input type="datetime-local" name="starts_at"></label><label>Closing date and time<input type="datetime-local" name="ends_at"></label><label class="wide">Instructions<textarea name="instructions" rows="3" placeholder="Enter instructions for candidates"></textarea></label><div class="wide"><button class="primary" type="submit">Create Examination Draft</button></div></form></section>
 <section class="data-card" id="admin-question-import"><div class="card-kicker">QUESTION PAPER IMPORT · PDF / COPY & PASTE</div><h3>Import complete question paper & answer sheet</h3><p class="muted tiny">Paste the complete paper and answer key separately, or upload a PDF. The portal extracts numbered questions and A–D options, matches answer letters, and previews everything before saving. Draft papers only.</p><div class="form-grid"><label class="wide">Choose an existing draft examination<select id="import-exam-select"><option value="">Select a draft question paper</option>${(exams||[]).filter(x=>x.status==="draft").map(x=>'<option value="'+esc(x.id)+'">'+esc(x.title)+' · '+esc(x.level)+'</option>').join('')}</select></label><label class="wide">Question paper text<textarea id="import-paper-text" rows="12" placeholder="1. Question text&#10;A) First option&#10;B) Second option&#10;C) Third option&#10;D) Fourth option&#10;&#10;2. Next question..."></textarea></label><label class="wide">Answer sheet<textarea id="import-answer-text" rows="6" placeholder="1. B&#10;2. A&#10;3. D&#10;..."></textarea></label><label>Marks per imported question<input id="import-question-marks" type="number" min="1" max="100" step="1" value="2" required></label><label class="wide">Or upload question paper PDF<input id="import-paper-pdf" type="file" accept="application/pdf,.pdf"></label><label class="wide">Or upload answer-key PDF<input id="import-answer-pdf" type="file" accept="application/pdf,.pdf"></label><div class="wide action-row"><button class="secondary" id="parse-import-btn" type="button">Check & Preview Question Paper</button><button class="primary" id="save-import-btn" type="button" disabled>Save Questions & Answer Key</button></div></div><div id="import-status" class="muted tiny" role="status"></div><div id="import-preview"></div></section>
 <section class="data-card" id="admin-paper-list"><div class="section-title"><h2>Question papers & examination control</h2></div>${examErr?'<p class="error">'+esc(examErr.message)+'</p>':(exams||[]).map(x=>'<article class="exam-card"><div class="exam-top"><div><h3>'+esc(x.title)+'</h3><p>'+esc(x.level)+' · '+x.total_marks+' marks · '+x.duration_minutes+' minutes · '+(qCounts[x.id]||0)+' questions</p></div><span class="status">'+esc(x.status)+'</span></div><div class="action-row"><button class="secondary" data-rename-exam="${x.id}" type="button">Rename examination</button><button class="secondary" onclick="addQuestion(\''+x.id+'\')">Add MCQ / Answer Key</button><button class="secondary" onclick="setExamStatus(\''+x.id+'\',\'published\')">Publish Paper</button><button class="secondary" onclick="setExamStatus(\''+x.id+'\',\'closed\')">Close Paper</button><button class="secondary" onclick="exportResults(\''+x.id+'\',\'xlsx\')">Export Results</button></div></article>').join('')||'<p class="muted">No papers created yet. Use the form above to create your first paper.</p>'}</section>
 <section class="data-card" id="admin-candidate-register"><div class="section-title"><h2>Registered candidates</h2><span class="portal-mark">${candidateRows?.length||0} SHOWN</span></div><div class="action-row"><button class="secondary" onclick="exportAccountIds('candidate')">Download Student Register</button></div>${candidateErr?'<p class="error">'+esc(candidateErr.message)+'</p>':(candidateRows||[]).length?'<div class="table-wrap"><table><thead><tr><th>Student ID</th><th>Name</th><th>Section</th><th>Level</th><th>Initial Password (BSG UID)</th></tr></thead><tbody>'+(candidateRows||[]).map(p=>'<tr><td><b>'+esc(p.candidate_id||'')+'</b></td><td>'+esc(p.full_name||'')+'</td><td>'+esc((p.section||'').toUpperCase())+'</td><td>'+esc(p.candidate_level||'')+'</td><td><b>'+esc(p.bsg_uid||'Not available')+'</b></td></tr>').join('')+'</tbody></table></div>':'<p class="muted">No student accounts registered yet.</p>'}</section>
 <section class="data-card"><div class="section-title"><h2>Examiner register</h2><span class="portal-mark">${examinerRows?.length||0} ACCOUNTS</span></div><div class="action-row"><button class="secondary" onclick="exportAccountIds('examiner')">Download Examiner Register</button></div>${listError?'<p class="error">'+esc(listError.message)+'</p>':(examinerRows||[]).length?'<div class="table-wrap"><table><thead><tr><th>Examiner ID</th><th>Section</th><th>Name</th><th>Email</th></tr></thead><tbody>'+(examinerRows||[]).map(p=>'<tr><td><b>'+esc(p.examiner_code||'')+'</b></td><td>'+esc((p.section||'').toUpperCase())+'</td><td>'+esc(p.full_name||'')+'</td><td>'+esc(p.email||'')+'</td></tr>').join('')+'</tbody></table></div>':'<p class="muted">No examiners created yet.</p>'}</section>
 <section class="data-card" id="admin-account-register"><div class="section-title"><h2>All Created Login Accounts</h2><span class="portal-mark">${(examinerRows||[]).length+(candidateRows||[]).length} ACCOUNTS</span></div><p class="muted tiny">Permanent account register from the database. Use this table to identify which login ID belongs to each person. Passwords are not stored or displayed here.</p><div class="table-wrap"><table><thead><tr><th>Role</th><th>Login ID</th><th>Name</th><th>Email</th><th>Section</th><th>Created</th></tr></thead><tbody>${[...(examinerRows||[]).map(p=>({role:"Examiner",id:p.examiner_code,name:p.full_name,email:p.email,section:p.section,created:p.created_at})),...(candidateRows||[]).map(p=>({role:"Student",id:p.candidate_id,name:p.full_name,email:"",section:p.section,created:p.created_at}))].sort((a,b)=>new Date(b.created||0)-new Date(a.created||0)).map(p=>'<tr><td>'+p.role+'</td><td><b>'+esc(p.id||"—")+'</b></td><td>'+esc(p.name||"")+'</td><td>'+esc(p.email||"—")+'</td><td>'+esc((p.section||"").toUpperCase())+'</td><td>'+(p.created?new Date(p.created).toLocaleDateString():"—")+'</td></tr>').join("")||'<tr><td colspan="6">No accounts created yet.</td></tr>'}</tbody></table></div></section><section class="data-card" id="admin-results"><h2>Results & reporting</h2><p class="muted tiny">Download result sheets for examinations that have student submissions.</p>${(exams||[]).map(x=>'<div class="action-row"><b>'+esc(x.title)+'</b><button class="secondary" onclick="exportResults(\''+x.id+'\',\'xlsx\')">Excel</button><button class="secondary" onclick="exportResults(\''+x.id+'\',\'pdf\')">Print / PDF</button></div>').join('')||'<p class="muted">No examinations available.</p>'}</section>
 <div class="notice">Super Admin controls examiner accounts, question papers, answer keys, publication and results oversight. The existing Super Admin account and credentials are unchanged.</div>`;
 const retryAdmin=$("retry-admin-queries");if(retryAdmin)retryAdmin.addEventListener("click",()=>renderDashboard());
 buildAdminWorkspace(root);
 const resultsSection=$("admin-results");
 if(resultsSection){
  const resultRows=resultsSection.querySelectorAll(".action-row");
  resultRows.forEach((row,index)=>{
   const exam=exams&&exams[index];if(!exam)return;
   const button=document.createElement("button");button.type="button";button.className="secondary";button.textContent="Publish Results";
   button.addEventListener("click",()=>publishResults(exam.id));
   row.insertBefore(button,row.children[1]||null);
  });
 }
 const examinerForm=$("examiner-create-form");if(examinerForm)examinerForm.addEventListener("submit",createUsers);
 const examForm=$("admin-exam-form");if(examForm)examForm.addEventListener("submit",createExam);
 const parseBtn=$("parse-import-btn");if(parseBtn)parseBtn.addEventListener("click",previewQuestionImport);
 const saveBtn=$("save-import-btn");if(saveBtn)saveBtn.addEventListener("click",saveQuestionImport);
 const pdfInput=$("import-paper-pdf");if(pdfInput)pdfInput.addEventListener("change",()=>{parsedQuestionImport=null;$("save-import-btn").disabled=true;$("import-status").textContent="Question-paper PDF selected. Choose Check & Preview to extract its text."});
 const answerPdfInput=$("import-answer-pdf");if(answerPdfInput)answerPdfInput.addEventListener("change",()=>{parsedQuestionImport=null;$("save-import-btn").disabled=true;$("import-status").textContent="Answer-key PDF selected. Choose Check & Preview to extract both files."});
}


let portalLanguage="en";
const portalLabels={overview:"अवलोकन",examiners:"परीक्षक प्रबंधन",candidates:"विद्यार्थी पंजीकरण",papers:"प्रश्नपत्र निर्माण",schedule:"परीक्षा समय-सारणी",results:"परिणाम और रिपोर्ट",credentials:"आईडी और लॉगिन केंद्र",monitoring:"दूरस्थ निगरानी",registration:"विद्यार्थी पंजीकरण",exams:"परीक्षा आवंटन",scripts:"जमा उत्तर पुस्तिकाएँ",myexams:"मेरी परीक्षाएँ",profile:"मेरी प्रोफ़ाइल",help:"निर्देश"};
const portalHindi={
 "Language":"भाषा","SECURE EXAMINATION SYSTEM":"सुरक्षित परीक्षा प्रणाली","OYMS Management ↗":"ओवाईएमएस प्रबंधन ↗","Portal Access →":"पोर्टल प्रवेश →","Home":"मुखपृष्ठ","About BSG":"भारत स्काउट्स एवं गाइड्स के बारे में","Official Links & Meetings":"आधिकारिक लिंक एवं बैठकें","Photo Gallery":"फोटो गैलरी","Portal Access":"पोर्टल प्रवेश","DIGITAL LEARNING & ASSESSMENT":"डिजिटल शिक्षण एवं मूल्यांकन","Excellence through":"उत्कृष्टता का मार्ग","knowledge.":"ज्ञान से।","One integrated Learning Management System for Scout and Guide learning resources, skill development and Computer-Based Tests (CBT).":"स्काउट एवं गाइड के अध्ययन संसाधनों, कौशल विकास और कंप्यूटर आधारित परीक्षाओं (CBT) के लिए एकीकृत शिक्षण प्रबंधन प्रणाली।","Student Examination Login":"विद्यार्थी परीक्षा लॉगिन","LEARN · SERVE · GROW":"सीखें · सेवा करें · आगे बढ़ें","OFFICIAL RESOURCES":"आधिकारिक संसाधन","Direct access to BSG and KVS notices, meetings, documents and connected services.":"BSG और KVS की सूचनाओं, बैठकों, दस्तावेज़ों तथा संबंधित सेवाओं तक सीधी पहुँच।","USEFUL LINKS":"उपयोगी लिंक","BSG Circulars":"BSG परिपत्र","Official circulars and instructions":"आधिकारिक परिपत्र एवं निर्देश","Loading workspace…":"कार्यस्थल लोड हो रहा है…","Loading monitoring events…":"निगरानी संबंधी जानकारी लोड हो रही है…","Overview":"अवलोकन","Examiner Management":"परीक्षक प्रबंधन","Student Register":"विद्यार्थी पंजी","Question Paper Studio":"प्रश्नपत्र निर्माण केंद्र","Exam Scheduling":"परीक्षा समय-सारणी","Results & Reports":"परिणाम एवं रिपोर्ट","ID & Credential Centre":"आईडी एवं लॉगिन केंद्र","Remote Monitoring":"दूरस्थ निगरानी","My Profile":"मेरी प्रोफ़ाइल","My Examinations":"मेरी परीक्षाएँ","Instructions":"निर्देश","BSG WORKSPACE":"BSG कार्यस्थल","Examination Control":"परीक्षा नियंत्रण","MAIN MENU":"मुख्य मेनू","BSG EXAMINATION MANAGEMENT":"BSG परीक्षा प्रबंधन","Super Admin Profile":"सुपर एडमिन प्रोफ़ाइल","Full Name":"पूरा नाम","Registered Email":"पंजीकृत ईमेल","Role":"भूमिका","Super Admin controls examiner accounts, question papers, answer keys, publication and results oversight. The existing Super Admin account and credentials are unchanged.":"सुपर एडमिन परीक्षक खातों, प्रश्नपत्रों, उत्तर कुंजियों, प्रकाशन और परिणामों का प्रबंधन करता है। मौजूदा सुपर एडमिन खाता और लॉगिन विवरण अपरिवर्तित हैं।","Dashboard could not finish loading":"डैशबोर्ड लोड नहीं हो सका","Your sign-in is still active. You can retry without signing in again. Existing examination and student records have not been changed.":"आपका लॉगिन अभी सक्रिय है। दोबारा लॉगिन किए बिना पुनः प्रयास कर सकते हैं। मौजूदा परीक्षा और विद्यार्थी रिकॉर्ड में कोई बदलाव नहीं हुआ है।","Retry workspace loading":"कार्यस्थल फिर से लोड करें","WORKSPACE CONNECTION":"कार्यस्थल कनेक्शन","Notification centre is temporarily unavailable:":"सूचना केंद्र अभी उपलब्ध नहीं है:","Create examiner credentials":"परीक्षक लॉगिन विवरण बनाएँ","Create separate Scout and Guide examiner accounts. The portal generates the Examiner ID.":"स्काउट और गाइड परीक्षकों के लिए अलग-अलग खाते बनाएँ। पोर्टल परीक्षक आईडी स्वतः बनाएगा।","Examiner full name":"परीक्षक का पूरा नाम","Assigned section":"निर्धारित वर्ग","Choose section":"वर्ग चुनें","Scout Examiner":"स्काउट परीक्षक","Guide Examiner":"गाइड परीक्षक","Official email address":"आधिकारिक ईमेल पता","Temporary password":"अस्थायी पासवर्ड","Generate Examiner ID & Create Account →":"परीक्षक आईडी बनाएँ और खाता खोलें →","QUESTION PAPER CONTROL":"प्रश्नपत्र नियंत्रण","Create a new examination paper":"नया परीक्षा प्रश्नपत्र बनाएँ","Flexible question count. Set the maximum marks and duration for this paper. Add 50, 60, 100 or more questions.":"प्रश्नों की संख्या अपनी आवश्यकता के अनुसार रखें। इस प्रश्नपत्र के अधिकतम अंक और अवधि निर्धारित करें। 50, 60, 100 या अधिक प्रश्न जोड़ें।","Examination name":"परीक्षा का नाम","Examination level":"परीक्षा स्तर","Select level":"स्तर चुनें","Maximum marks":"अधिकतम अंक","Duration (minutes)":"अवधि (मिनट)","Start date and time":"आरंभ दिनांक और समय","Closing date and time":"समापन दिनांक और समय","Instructions":"निर्देश","Create Examination Draft":"परीक्षा का प्रारूप बनाएँ","QUESTION PAPER IMPORT · PDF / COPY & PASTE":"प्रश्नपत्र आयात · PDF / कॉपी एवं पेस्ट","Import complete question paper & answer sheet":"पूरा प्रश्नपत्र और उत्तर-पत्र आयात करें","Paste the complete paper and answer key separately, or upload a PDF. The portal extracts numbered questions and A–D options, matches answer letters, and previews everything before saving. Draft papers only.":"पूरा प्रश्नपत्र और उत्तर कुंजी अलग-अलग पेस्ट करें या PDF अपलोड करें। पोर्टल क्रमांकित प्रश्न और A–D विकल्प निकालकर उत्तरों का मिलान करेगा और सहेजने से पहले पूर्वावलोकन दिखाएगा। केवल प्रारूप प्रश्नपत्रों के लिए।","Choose an existing draft examination":"मौजूदा प्रारूप परीक्षा चुनें","Question paper text":"प्रश्नपत्र का पाठ","Answer sheet":"उत्तर-पत्र","Marks per imported question":"प्रति आयातित प्रश्न अंक","Or upload question paper PDF":"या प्रश्नपत्र PDF अपलोड करें","Or upload answer-key PDF":"या उत्तर कुंजी PDF अपलोड करें","Check & Preview Question Paper":"जाँचें और प्रश्नपत्र का पूर्वावलोकन करें","Save Questions & Answer Key":"प्रश्न और उत्तर कुंजी सहेजें","Question papers & examination control":"प्रश्नपत्र एवं परीक्षा नियंत्रण","Add MCQ / Answer Key":"बहुविकल्पीय प्रश्न / उत्तर कुंजी जोड़ें","Publish Paper":"प्रश्नपत्र प्रकाशित करें","Close Paper":"प्रश्नपत्र बंद करें","Export Results":"परिणाम निर्यात करें","No papers created yet. Use the form above to create your first paper.":"अभी कोई प्रश्नपत्र नहीं बनाया गया है। पहला प्रश्नपत्र बनाने के लिए ऊपर दिया गया फ़ॉर्म भरें।","Registered candidates":"पंजीकृत अभ्यर्थी","Download Student Register":"विद्यार्थी पंजी डाउनलोड करें","No student accounts registered yet.":"अभी कोई विद्यार्थी खाता पंजीकृत नहीं है।","Examiner register":"परीक्षक पंजी","Download Examiner Register":"परीक्षक पंजी डाउनलोड करें","No examiners created yet.":"अभी कोई परीक्षक खाता नहीं बनाया गया है।","All Created Login Accounts":"बनाए गए सभी लॉगिन खाते","Permanent account register from the database. Use this table to identify which login ID belongs to each person. Passwords are not stored or displayed here.":"डेटाबेस में उपलब्ध स्थायी खाता पंजी। इस तालिका से प्रत्येक व्यक्ति की लॉगिन आईडी पहचानें। पासवर्ड यहाँ संग्रहीत या प्रदर्शित नहीं किए जाते।","Results & reporting":"परिणाम एवं रिपोर्टिंग","Download result sheets for examinations that have student submissions.":"जिन परीक्षाओं में विद्यार्थियों ने उत्तर जमा किए हैं, उनकी परिणाम पत्रक डाउनलोड करें।","Print / PDF":"प्रिंट / PDF","Excel":"एक्सेल","Create Question Paper":"प्रश्नपत्र बनाएँ","Create examination and add 50 MCQs":"परीक्षा बनाएँ और 50 बहुविकल्पीय प्रश्न जोड़ें","Examiner ID Creation":"परीक्षक आईडी बनाएँ","Create Scout and Guide examiner logins":"स्काउट और गाइड परीक्षकों के लॉगिन बनाएँ","Export ID Registers":"आईडी पंजी निर्यात करें","Download examiner and student IDs":"परीक्षक और विद्यार्थी आईडी डाउनलोड करें","Examination Management":"परीक्षा प्रबंधन","Publish, close and monitor papers":"प्रश्नपत्र प्रकाशित करें, बंद करें और निगरानी करें","Results & Exports":"परिणाम एवं निर्यात","Download result sheets and reports":"परिणाम पत्रक और रिपोर्ट डाउनलोड करें","Create a separate login for each Scout or Guide examiner. The portal generates the Examiner Login ID automatically.":"प्रत्येक स्काउट या गाइड परीक्षक के लिए अलग लॉगिन बनाएँ। पोर्टल परीक्षक लॉगिन आईडी स्वतः बनाएगा।","Create Examiner Profile & Login":"परीक्षक प्रोफ़ाइल और लॉगिन बनाएँ","Create notification sender login":"सूचना प्रेषक लॉगिन बनाएँ","Search students":"विद्यार्थियों को खोजें","Search by name, Student ID, Scout / Guide number or level":"नाम, विद्यार्थी आईडी, स्काउट / गाइड नंबर या स्तर से खोजें","Student":"विद्यार्थी","Section":"वर्ग","Level":"स्तर","Account":"खाता","Registered":"पंजीकरण दिनांक","Active":"सक्रिय","Locked":"अवरुद्ध","No examinations created yet.":"अभी कोई परीक्षा नहीं बनाई गई है.","Examinations":"परीक्षाएँ","Examiner Profiles":"परीक्षक प्रोफ़ाइल","Registered Students":"पंजीकृत विद्यार्थी","Submitted Answer Sheets":"जमा उत्तर-पत्र","Create examination":"परीक्षा बनाएँ","Examination / progression":"परीक्षा / प्रगति स्तर","Select examination":"परीक्षा चुनें","Examination name":"परीक्षा का नाम","Total marks":"कुल अंक","Duration (minutes)":"अवधि (मिनट)","Start date & time":"आरंभ दिनांक एवं समय","End date & time":"समापन दिनांक एवं समय","Student instructions":"विद्यार्थियों के लिए निर्देश","Create examination draft":"परीक्षा प्रारूप बनाएँ","Examination papers & results":"परीक्षा प्रश्नपत्र एवं परिणाम","Open exam":"परीक्षा शुरू करें","Close exam":"परीक्षा बंद करें","Add MCQ & answer key":"बहुविकल्पीय प्रश्न और उत्तर कुंजी जोड़ें","No examinations available.":"कोई परीक्षा उपलब्ध नहीं है.","Welcome to your examination desk":"आपके परीक्षा कार्यस्थल में स्वागत है","Student Overview":"विद्यार्थी अवलोकन","My Examinations":"मेरी परीक्षाएँ","Examination Instructions":"परीक्षा निर्देश","Submit examination":"परीक्षा जमा करें","EXAM IN PROGRESS":"परीक्षा जारी है","Your start time is recorded by the server. Do not close the page before submitting. If the exam window or duration expires, the server will reject late submissions.":"आपका आरंभ समय सर्वर पर दर्ज किया जाता है। उत्तर जमा करने से पहले पृष्ठ बंद न करें। समय सीमा समाप्त होने पर देर से जमा किए गए उत्तर सर्वर स्वीकार नहीं करेगा।","Create a new examination paper":"नया परीक्षा प्रश्नपत्र बनाएँ","Question papers":"प्रश्नपत्र","Submissions":"जमा उत्तर-पत्र","Examination control":"परीक्षा नियंत्रण","STUDENT REGISTRATION":"विद्यार्थी पंजीकरण","Register a Scout / Guide candidate":"स्काउट / गाइड अभ्यर्थी का पंजीकरण करें","Examiner Login ID":"परीक्षक लॉगिन आईडी","Student ID":"विद्यार्थी आईडी","Student Name":"विद्यार्थी का नाम","BSG UID":"BSG यूआईडी","Search":"खोजें","Save":"सहेजें","Cancel":"रद्द करें","Submit":"जमा करें","Loading…":"लोड हो रहा है…","Retry":"पुनः प्रयास करें","Notifications":"सूचनाएँ","Notification Centre":"सूचना केंद्र","No notifications yet.":"अभी कोई सूचना नहीं है।","Published":"प्रकाशित","Draft":"प्रारूप","Delete":"हटाएँ","Edit":"संपादित करें","Update":"अपडेट करें","Create":"बनाएँ","Download":"डाउनलोड करें","View":"देखें","Name":"नाम","Email":"ईमेल","Password":"पासवर्ड","Date":"दिनांक","Time":"समय","Status":"स्थिति","Search by name, Student ID, Scout / Guide number or level":"नाम, विद्यार्थी आईडी, स्काउट / गाइड नंबर या स्तर से खोजें"};
const portalEnglish={overview:"Overview",examiners:"Examiner Management",candidates:"Student Register",papers:"Question Paper Studio",schedule:"Exam Scheduling",results:"Results & Reports",credentials:"ID & Credential Centre",monitoring:"Remote Monitoring",registration:"Student Registration",exams:"Examination Assignment",scripts:"Submitted Answer Sheets",myexams:"My Examinations",profile:"My Profile",help:"Instructions"};
function translatePortalNode(node,hi){
 if(node.nodeType===Node.TEXT_NODE){const raw=node.nodeValue;const key=raw.trim();if(!key)return;const value=hi?portalHindi[key]:Object.keys(portalHindi).find(k=>portalHindi[k]===key);if(value){const lead=raw.match(/^\\s*/)?.[0]||"",tail=raw.match(/\\s*$/)?.[0]||"";node.nodeValue=lead+(hi?portalHindi[key]:value)+tail;}return;}
 if(node.nodeType!==Node.ELEMENT_NODE)return;
 for(const attr of ["placeholder","title","aria-label"]){const value=node.getAttribute(attr);if(!value)continue;const translated=hi?portalHindi[value]:Object.keys(portalHindi).find(k=>portalHindi[k]===value);if(translated)node.setAttribute(attr,hi?translated:translated);}
 if(node.tagName==="OPTION"&&node.value==="hi")node.textContent="हिन्दी";
 if(node.tagName==="OPTION"&&node.value==="en")node.textContent="English";
 node.childNodes.forEach(child=>translatePortalNode(child,hi));
}
function applyPortalLanguage(){
 const hi=portalLanguage==="hi";
 document.documentElement.lang=hi?"hi":"en";
 document.querySelectorAll(".samagam-nav button").forEach(b=>{const span=b.querySelector("span:nth-child(2)");if(span)span.textContent=hi?portalLabels[b.dataset.page]||portalEnglish[b.dataset.page]||span.textContent:portalEnglish[b.dataset.page]||span.textContent;});
 document.querySelectorAll(".samagam-page").forEach(p=>{const h=p.querySelector(".samagam-page-heading h2");if(h)h.textContent=hi?portalLabels[p.dataset.page]||portalEnglish[p.dataset.page]||h.textContent:portalEnglish[p.dataset.page]||h.textContent;});
 translatePortalNode(document.body,hi);
}
let portalLanguageObserver;
function watchPortalLanguage(){
 if(portalLanguageObserver)portalLanguageObserver.disconnect();
 portalLanguageObserver=new MutationObserver(records=>{if(portalLanguage!=="hi")return;for(const record of records){if(record.type==="childList")record.addedNodes.forEach(n=>translatePortalNode(n,true));else if(record.type==="characterData")translatePortalNode(record.target,true);}});
 portalLanguageObserver.observe(document.body,{subtree:true,childList:true,characterData:true});
}
const languageSelect=$("portal-language");
if(languageSelect)languageSelect.addEventListener("change",()=>{portalLanguage=languageSelect.value;applyPortalLanguage();toast(portalLanguage==="hi"?"पोर्टल अब हिन्दी में दिखाया जा रहा है। परीक्षा प्रश्नों की मूल भाषा यथावत रहेगी।":"The portal is now displayed in English.");});
watchPortalLanguage();

function openAdminModule(id){
 document.querySelectorAll(".samagam-page").forEach(p=>p.classList.toggle("active",p.dataset.page===id));
 document.querySelectorAll(".samagam-nav button").forEach(b=>b.classList.toggle("active",b.dataset.page===id));
 const selected=document.querySelector('.samagam-nav button[data-page="'+id+'"]');
 if(selected&&$("dash-title"))$("dash-title").textContent=selected.dataset.title||selected.textContent.trim();applyPortalLanguage();
}
function buildAdminWorkspace(root){
 const stats=root.querySelector(".stats"),quick=root.querySelector(".admin-module-grid");
 const examinerCreate=$("admin-examiner-create"),candidateRegister=$("admin-candidate-register");
 const paperCreate=$("admin-paper-create"),paperImport=$("admin-question-import");
 const paperList=$("admin-paper-list"),results=$("admin-results");
 const examinerRegister=[...root.querySelectorAll(".data-card")].find(x=>x.querySelector("h2")?.textContent.trim()==="Examiner register");
 const notice=[...root.querySelectorAll(".notice")].at(-1);
 const shell=document.createElement("div");shell.className="samagam-layout";
 const sidebar=document.createElement("aside");sidebar.className="samagam-sidebar";
 sidebar.innerHTML='<div class="samagam-side-brand"><span>⚜</span><div><b>BSG WORKSPACE</b><small>Examination Control</small></div></div><div class="samagam-nav-label">MAIN MENU</div>';
 const nav=document.createElement("nav");nav.className="samagam-nav";
 const items=[["overview","⌂","Overview"],["profile","♙","My Profile"],["examiners","♙","Examiner Management"],["candidates","▣","Student Register"],["papers","▤","Question Paper Studio"],["schedule","◷","Exam Scheduling"],["results","▥","Results & Reports"],["credentials","▧","ID & Credential Centre"],["monitoring","◉","Remote Monitoring"]];
 const pages=document.createElement("div");pages.className="samagam-pages";
 const addPage=(id,title,nodes=[])=>{const page=document.createElement("section");page.className="samagam-page";page.dataset.page=id;const h=document.createElement("div");h.className="samagam-page-heading";h.innerHTML='<span class="eyebrow">BSG EXAMINATION MANAGEMENT</span><h2>'+title+'</h2>';page.appendChild(h);nodes.filter(Boolean).forEach(n=>page.appendChild(n));pages.appendChild(page)};
 items.forEach(([id,icon,title])=>{const b=document.createElement("button");b.type="button";b.dataset.page=id;b.dataset.title=title;b.innerHTML='<span class="nav-icon">'+icon+'</span><span>'+title+'</span><span class="nav-chevron">›</span>';b.addEventListener("click",()=>openAdminModule(id));nav.appendChild(b)});
 sidebar.appendChild(nav);const sideFoot=document.createElement("div");sideFoot.className="samagam-side-foot";sideFoot.textContent="SANKALP CBT into LMS Portal";sidebar.appendChild(sideFoot);
 const adminProfile=document.createElement("section");adminProfile.className="data-card";adminProfile.innerHTML='<h3>Super Admin Profile</h3><div class="credential-row"><span>Full Name</span><b>'+esc(currentProfile.full_name||"")+'</b></div><div class="credential-row"><span>Registered Email</span><b>'+esc(currentProfile.email||"")+'</b></div><div class="credential-row"><span>Role</span><b>SUPER ADMIN</b></div>';
 addPage("overview","Overview",[stats,quick,notice]);
 addPage("profile","My Profile",[adminProfile]);
 addPage("examiners","Examiner Management",[examinerCreate,examinerRegister]);
 addPage("candidates","Student Register",[candidateRegister]);
 addPage("papers","Question Paper Studio",[paperCreate,paperImport]);
 addPage("schedule","Examination Scheduling",[paperList]);
 addPage("results","Results & Reports",[results]);
 const credential=document.createElement("section");credential.className="data-card";credential.innerHTML='<h3>Credential registers</h3><p class="muted tiny">Download seven-digit student IDs and Examiner IDs. Passwords are excluded from general registers.</p><div class="action-row"><button class="secondary" type="button" id="export-examiner-ids">Export Examiner IDs (Excel)</button><button class="secondary" type="button" id="export-candidate-ids">Export Student IDs (Excel)</button></div>';
 const accountRegister=$("admin-account-register");
 addPage("credentials","ID & Credential Centre",[credential,accountRegister]);
 const monitor=document.createElement("section");monitor.className="data-card";monitor.innerHTML='<h3>Remote examination incident log</h3><p class="muted tiny">Alerts require examiner review. Browser events cannot prove cheating or detect use of a second device.</p><div id="admin-proctoring-content" class="muted">Loading monitoring events…</div>';
 addPage("monitoring","Remote Monitoring",[monitor]);
 shell.appendChild(sidebar);shell.appendChild(pages);root.replaceChildren(shell);
 const exportExaminerButton=$("export-examiner-ids"),exportStudentButton=$("export-candidate-ids");
 if(exportExaminerButton)exportExaminerButton.addEventListener("click",()=>exportAccountIds("examiner"));
 if(exportStudentButton)exportStudentButton.addEventListener("click",()=>exportAccountIds("candidate"));
 openAdminModule("overview");applyPortalLanguage();loadAdminProctorEvents();
}
async function loadAdminProctorEvents(){
 const host=$("admin-proctoring-content");if(!host)return;
 const {data:events,error}=await db.from("proctoring_events").select("*").order("created_at",{ascending:false}).limit(150);
 if(error){host.textContent="Monitoring events are unavailable: "+error.message;return}
 const ids=[...new Set((events||[]).map(x=>x.student_id))];
 const {data:profiles}=ids.length?await db.from("profiles").select("id,full_name,candidate_id,section").in("id",ids):{data:[]};
 const map=Object.fromEntries((profiles||[]).map(p=>[p.id,p]));
 host.innerHTML=(events||[]).length?'<div class="table-wrap"><table><thead><tr><th>Student</th><th>Section</th><th>Incident</th><th>Time</th></tr></thead><tbody>'+(events||[]).map(ev=>{const p=map[ev.student_id]||{};return '<tr><td>'+esc(p.full_name||"Student")+'<small> '+esc(p.candidate_id||"")+'</small></td><td>'+esc((p.section||"").toUpperCase())+'</td><td>'+esc(ev.event_type.replaceAll("_"," "))+'</td><td>'+new Date(ev.created_at).toLocaleString()+'</td></tr>'}).join('')+'</tbody></table></div>':'<p class="muted">No remote monitoring alerts have been recorded.</p>';
}

async function createUsers(e){
 e.preventDefault();const fd=new FormData(e.currentTarget);
 const user={full_name:String(fd.get("full_name")||"").trim(),email:String(fd.get("email")||"").trim().toLowerCase(),password:String(fd.get("password")||""),section:String(fd.get("section")||""),role:"examiner"};
 if(!user.full_name||!user.email||!["scout","guide"].includes(user.section)||user.password.length<8)return toast("Enter name, section, email and a password of at least 8 characters.");
 const button=e.currentTarget.querySelector('button[type="submit"]');button.disabled=true;button.textContent="Creating secure account…";
 const {data,error}=await db.functions.invoke("admin-create-users",{body:{users:[user]}});
 if(error){button.disabled=false;button.textContent="Generate Examiner ID & Create Account →";return toast(error.message)}
 const result=data?.results?.[0];if(!result?.success){button.disabled=false;button.textContent="Generate Examiner ID & Create Account →";return toast(result?.error||"Examiner account could not be created.")}
 await adminDashboard($("dash-content"));
 const panel=$("created-credentials");
 panel.innerHTML='<div class="created-head">✓ Examiner account created successfully</div><div class="credential-row"><span>Examiner ID</span><b>'+esc(result.examiner_id)+'</b><button type="button" class="secondary" onclick="navigator.clipboard.writeText(\''+esc(result.examiner_id)+'\').then(()=>toast(\'Examiner ID copied\'))">Copy ID</button></div><div class="credential-row"><span>Login email</span><b>'+esc(user.email)+'</b></div><div class="credential-row"><span>Temporary Password</span><b>'+esc(user.password)+'</b></div><p class="muted tiny">Save these credentials securely now. Supabase stores the password as a secure hash; it cannot be retrieved later.</p>';
 panel.classList.remove("hidden");toast("Examiner account created: "+result.examiner_id);
}
/* Student CBT workspace: instruction gate, question palette and review navigation. */
function paintQuestion(){
  if(!activeExam)return;
  const {questions,responses,review,currentIndex}=activeExam;
  const q=questions[currentIndex],answer=responses[q.id]||"";
  const palette=questions.map((item,i)=>{
    const answered=!!String(responses[item.id]||"").trim(),marked=review.has(item.id);
    const cls=marked?(answered?"answered-review":"review"):answered?"answered":"not-answered";
    return '<button type="button" class="palette-item '+cls+(i===currentIndex?' current':'')+'" data-q-index="'+i+'" aria-label="Question '+(i+1)+'">'+(i+1)+'</button>';
  }).join("");
  const options=q.question_type==="mcq"?(q.options||[]).map((o,i)=>'<label class="cbt-option"><input type="radio" name="cbt-answer" value="'+esc(o)+'" '+(answer===o?'checked':'')+'><span>'+esc(o)+'</span></label>').join(""):'<textarea id="cbt-text-answer" class="answer-input" rows="5" placeholder="Type your answer here…">'+esc(answer)+'</textarea>';
  $("dash-content").innerHTML='<div class="cbt-head"><div><span class="eyebrow">EXAMINATION IN PROGRESS</span><h2>'+esc(activeExam.exam.title)+'</h2><p>'+esc(currentProfile.full_name)+' · '+esc(activeExam.exam.level)+'</p></div><div class="cbt-clock"><span>TIME LEFT</span><strong id="timer">--:--</strong></div></div><div class="notice proctor-notice" id="proctor-warning">Remote examination monitoring is active. Keep this examination page open; activity alerts may be reviewed by your examiner.</div><div class="cbt-layout"><section class="cbt-main"><div class="cbt-question-head"><b>Question '+(currentIndex+1)+' of '+questions.length+'</b><span>'+esc(q.marks)+' mark(s)</span></div><div class="cbt-question"><h3>'+esc(q.question_text)+'</h3><div id="cbt-answer-area">'+options+'</div></div><div class="cbt-controls"><button class="secondary" id="clear-answer" type="button">Clear Response</button><button class="secondary" id="mark-review" type="button">Mark for Review & Next</button><button class="primary" id="save-next" type="button">Save & Next</button></div><div class="cbt-bottom"><button class="secondary" id="previous-q" type="button" '+(currentIndex===0?'disabled':'')+'>Previous</button><button class="primary" id="submit-final" type="button">Submit Examination</button></div></section><aside class="cbt-side"><h3>Question Palette</h3><p class="muted tiny">Select a number to move to that question.</p><div class="palette">'+palette+'</div><div class="palette-legend"><span><i class="answered"></i> Answered</span><span><i class="not-answered"></i> Not answered</span><span><i class="review"></i> Marked for review</span><span><i class="answered-review"></i> Answered & review</span></div><div class="cbt-summary"><b>'+questions.filter(x=>String(responses[x.id]||"").trim()).length+'</b> answered · <b>'+questions.length-questions.filter(x=>String(responses[x.id]||"").trim()).length+'</b> remaining</div></aside></div>';
  document.querySelectorAll("[data-q-index]").forEach(el=>el.addEventListener("click",()=>{captureAnswer();activeExam.currentIndex=Number(el.dataset.qIndex);paintQuestion()}));
  $("clear-answer").addEventListener("click",()=>{delete activeExam.responses[q.id];activeExam.review.delete(q.id);paintQuestion()});
  $("mark-review").addEventListener("click",()=>{captureAnswer();activeExam.review.add(q.id);if(currentIndex<questions.length-1)activeExam.currentIndex++;paintQuestion()});
  $("save-next").addEventListener("click",()=>{captureAnswer();activeExam.review.delete(q.id);if(currentIndex<questions.length-1)activeExam.currentIndex++;paintQuestion()});
  $("previous-q").addEventListener("click",()=>{captureAnswer();activeExam.currentIndex=Math.max(0,currentIndex-1);paintQuestion()});
  $("submit-final").addEventListener("click",()=>submitExam(false));
  const area=$("cbt-answer-area");
  area.querySelectorAll('input[name="cbt-answer"]').forEach(el=>el.addEventListener("change",captureAnswer));
  const ta=$("cbt-text-answer");if(ta)ta.addEventListener("input",captureAnswer);
}
async function saveExamProgress(){
 if(!activeExam)return;
 const {error}=await db.rpc("save_exam_progress",{p_exam_id:activeExam.exam.id,p_answers:activeExam.responses});
 if(error&&activeExam)toast("Answer auto-save warning: "+error.message);
}
function captureAnswer(){
  if(!activeExam)return;
  const q=activeExam.questions[activeExam.currentIndex];
  const selected=document.querySelector('input[name="cbt-answer"]:checked');
  const typed=$("cbt-text-answer");
  if(selected)activeExam.responses[q.id]=selected.value;
  else if(typed)activeExam.responses[q.id]=typed.value;
  if(saveTimer)clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>{saveTimer=null;saveExamProgress()},450);
}
function shuffledCopy(items){const out=[...items];for(let i=out.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[out[i],out[j]]=[out[j],out[i]]}return out}
function showExamInstructions(exam,instructions){
 return new Promise(resolve=>{
  const previous=document.activeElement;
  const dialog=document.createElement("dialog");
  dialog.setAttribute("aria-labelledby","exam-instruction-title");
  dialog.style.cssText="width:min(620px,calc(100% - 24px));max-height:90vh;overflow:auto;border:0;border-radius:18px;padding:0;color:#24113f;background:white;box-shadow:0 20px 70px #24113f55";
  dialog.innerHTML='<div style="background:#40117d;color:white;padding:20px"><small> SANKALP · CBT EXAMINATION </small><h2 id="exam-instruction-title" style="margin:5px 0">Examination Instructions</h2></div><div style="padding:20px"><h3 data-title></h3><p data-meta></p><div data-instructions style="white-space:pre-wrap;line-height:1.6"></div><label style="display:flex;gap:12px;align-items:flex-start;background:#f4eafa;padding:15px;border-radius:10px;margin:20px 0;cursor:pointer"><input type="checkbox" data-agree style="width:20px;height:20px;flex:none"><span>I have read and understood the instructions and am ready to start the examination.</span></label><div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap"><button type="button" class="secondary" data-cancel>Back</button><button type="button" class="primary" data-start disabled>Start Examination →</button></div></div>';
  dialog.querySelector("[data-title]").textContent=exam.title;
  dialog.querySelector("[data-meta]").textContent="Duration: "+exam.duration_minutes+" minutes · Maximum marks: "+exam.total_marks;
  dialog.querySelector("[data-instructions]").textContent=instructions;
  const agree=dialog.querySelector("[data-agree]"),start=dialog.querySelector("[data-start]");
  const finish=ok=>{dialog.close();dialog.remove();previous?.focus();resolve(ok)};
  agree.addEventListener("change",()=>{start.disabled=!agree.checked});
  start.addEventListener("click",()=>{if(agree.checked)finish(true)});
  dialog.querySelector("[data-cancel]").addEventListener("click",()=>finish(false));
  dialog.addEventListener("cancel",e=>{e.preventDefault();finish(false)});
  document.body.append(dialog);dialog.showModal();agree.focus();
 });
}
async function startExam(id){
  const {data:exam,error:ee}=await db.from("exams").select("*").eq("id",id).single();
  if(ee||!exam)return toast(ee?.message||"Examination not found.");
  const instructions=exam.instructions||"Read every question carefully. Select one option for MCQs. You can move between questions using the palette. Save your responses before submitting. The server timer starts when you begin. No negative marking.";
  if(!await showExamInstructions(exam,instructions))return;
  if(document.documentElement.requestFullscreen)document.documentElement.requestFullscreen().catch(()=>{});
  const {data:started,error:se}=await db.rpc("start_exam",{p_exam_id:id});
  if(se)return toast(se.message);
  const {data:questions,error:qe}=await db.from("questions").select("*").eq("exam_id",id).order("position");
  if(qe||!questions?.length)return toast(qe?.message||"Questions are not available.");
  const {data:saved,error:progressError}=await db.rpc("get_exam_progress",{p_exam_id:id});
  if(progressError)return toast(progressError.message);
  const randomized=shuffledCopy(questions.map(q=>({...q,options:Array.isArray(q.options)?shuffledCopy(q.options):q.options})));
  activeExam={exam,questions:randomized,startedAt:new Date(started).getTime(),responses:saved||{},review:new Set(),currentIndex:0,incidentCount:0};
  bindRemoteExamMonitoring();
  paintQuestion();
  const tick=()=>{
    if(!activeExam)return;
    const left=Math.max(0,Math.ceil((activeExam.startedAt+activeExam.exam.duration_minutes*60000-Date.now())/1000));
    const clock=$("timer");if(clock)clock.textContent=Math.floor(left/60)+":"+String(left%60).padStart(2,"0");
    if(left<=0){clearInterval(examTimer);submitExam(true)}
  };
  tick();examTimer=setInterval(tick,1000);
}
async function submitExam(auto){
  if(!activeExam)return;
  captureAnswer();
  if(saveTimer){clearTimeout(saveTimer);saveTimer=null;}
  const questions=activeExam.questions,examId=activeExam.exam.id;
  const answered=questions.filter(q=>String(activeExam.responses[q.id]||"").trim()).length;
  if(!auto&&!confirm("Submit this examination?\n\nAnswered: "+answered+"\nUnanswered: "+(questions.length-answered)+"\n\nYou cannot submit again after this."))return;
  clearInterval(examTimer);
  const answers=questions.map(q=>({question_id:q.id,answer_text:String(activeExam.responses[q.id]||"")}));
  const {error}=await db.rpc("submit_exam",{p_exam_id:examId,p_answers:answers});
  if(error){toast(error.message);return}
  activeExam=null;
  toast(auto?"Time expired. Your answers were submitted.":"Examination submitted successfully.");
  await studentDashboard($("dash-content"));
}

/* Member session inactivity: warn at 9 minutes; sign out at 10. */
(function(){
 const LIMIT=10*60*1000, WARN=60*1000;
 let last=Date.now(), warning=null;
 function reset(){last=Date.now();if(warning){warning.remove();warning=null;}}
 function check(){
  if(!currentProfile){reset();return;}
  const left=LIMIT-(Date.now()-last);
  if(left<=0){if(warning){warning.remove();warning=null;}void performPortalLogout();return;}
  if(left<=WARN){
   if(!warning){
    warning=document.createElement("div");warning.setAttribute("role","alertdialog");warning.setAttribute("aria-label","Session timeout warning");
    warning.style.cssText="position:fixed;inset:0;z-index:100000;background:#24113fb3;display:grid;place-items:center;padding:16px";
    warning.innerHTML='<section style="background:white;color:#24113f;border-radius:16px;padding:24px;width:min(380px,100%);box-shadow:0 12px 45px #0004"><h2>Are you still there?</h2><p>Your session will end due to inactivity in <strong data-idle-count></strong>.</p><button type="button" class="primary" data-stay>Stay signed in</button></section>';
    document.body.appendChild(warning);warning.querySelector("[data-stay]").onclick=reset;
   }
   warning.querySelector("[data-idle-count]").textContent=Math.ceil(left/1000)+" seconds";
  }
 }
 ["pointerdown","keydown","touchstart","scroll"].forEach(e=>document.addEventListener(e,()=>{if(!warning)reset();},{passive:true,capture:true}));
 document.addEventListener("visibilitychange",()=>{if(!document.hidden)check();});
 setInterval(check,1000);
})();

/* Admin-only examination title editing. */
document.addEventListener("click",async function(e){
 const b=e.target.closest?.("[data-rename-exam]");if(!b||currentRole!=="admin"||!db)return;
 const id=b.dataset.renameExam;
 const {data:exam,error}=await db.from("exams").select("id,title,level").eq("id",id).single();
 if(error||!exam)return toast(error?.message||"Examination not found.");
 const suggested=/pravesh/i.test(exam.title)&&/pratham/i.test(exam.title)&&/set\s*a\b/i.test(exam.title)?"Pratham Sopan Test — Year 2026-27 Session":exam.title;
 const value=window.prompt("Examination title",suggested);if(value===null)return;
 const title=value.trim();if(!title||title.length>140)return toast("Enter a title of 1–140 characters.");
 const {error:up}=await db.from("exams").update({title}).eq("id",id);
 if(up)return toast(up.message);toast("Examination title updated.");await renderDashboard();
});
