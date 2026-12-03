import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { CalendarDays, CircleAlert, Clock3, RefreshCw, Search, ShieldCheck, Stethoscope } from 'lucide-react';
import { supabase } from '@/lib/supabase';

type Props = { user: User | null; onToast: (message: string) => void };
type Role = 'patient' | 'citizen' | 'doctor' | 'nurse' | 'admin';
type Professional = { user_id: string; display_name: string; role: 'doctor' | 'nurse'; specialization: string; workplace: string; bio: string; consultation_fee_minor: number; currency: string; accepts_video: boolean; average_rating: number; rating_count: number };
type Slot = { id: string; professional_id: string; starts_at: string; ends_at: string; slot_minutes: number; is_available: boolean };
type Booking = { id: string; user_id: string; title: string; doctor: string; appointment_date: string; appointment_time: string; appointment_status: string; appointment_kind: string; provider_id: string | null; duration_minutes: number; proposed_date: string | null; proposed_time: string | null; notes: string | null };
type Application = { user_id: string; role: 'doctor' | 'nurse'; full_name: string; specialization: string; workplace: string; registration_number: string; certificate_path: string; review_status: 'pending' | 'verified' | 'rejected'; review_note: string | null };
type JitsiFrame = { dispose:()=>void; addListener:(event:string,listener:()=>void)=>void };
type VideoAccess = { domain:string; appId:string; roomName:string; jwt:string };

const dateLabel = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
const localDateTimeInput = (date: Date) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}T${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`;
const defaultRequestedTime = () => { const date = new Date(); date.setDate(date.getDate()+1); date.setHours(9,0,0,0); return localDateTimeInput(date); };
const bookedDateLabel = (date:string,time:string) => dateLabel(`${date}T${time}Z`);

export default function CarePortal({ user, onToast }: Props) {
  const [role, setRole] = useState<Role | null>(null);
  const [application, setApplication] = useState<Application | null>(null);
  const [directory, setDirectory] = useState<Professional[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [pending, setPending] = useState<Application[]>([]);
  const [selected, setSelected] = useState<Professional | null>(null);
  const [busy, setBusy] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshInFlight = useRef(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [availabilityDays, setAvailabilityDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [availabilityStartTime, setAvailabilityStartTime] = useState('09:00');
  const [availabilityEndTime, setAvailabilityEndTime] = useState('17:00');
  const [availabilityDuration, setAvailabilityDuration] = useState(30);
  const [availabilityWeeks, setAvailabilityWeeks] = useState(2);
  const [fee, setFee] = useState('');
  const [videoEnabled, setVideoEnabled] = useState(false);
  const [videoAccess, setVideoAccess] = useState<VideoAccess|null>(null);
  const [callLoading, setCallLoading] = useState(false);
  const closeVideo = useCallback(() => setVideoAccess(null), []);
  const [reviewedAppointmentIds, setReviewedAppointmentIds] = useState<string[]>([]);
  const [alternativeSlot, setAlternativeSlot] = useState<Record<string,string>>({});
  const [bookingNote,setBookingNote]=useState('');
  const [requestedTime,setRequestedTime]=useState(defaultRequestedTime);
  const [bookingKind,setBookingKind]=useState<'in_person'|'video'>('in_person');
  const [confirmSlot,setConfirmSlot]=useState<Slot|null>(null);
  const [openSlotsOnly,setOpenSlotsOnly]=useState(false);

  const refresh = useCallback(async () => {
    if (!supabase || !user) { setError('Sign in to view appointments and verified professionals.'); return; }
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    setIsRefreshing(true); setBusy(true); setError('');
    try {
      const roleResult = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle();
      if (roleResult.error) throw roleResult.error;
      const actualRole = (roleResult.data?.role ?? 'patient') as Role; setRole(actualRole);
      const [applicationResult, directoryResult, slotResult, bookingResult] = await Promise.all([
        supabase.from('professional_applications').select('*').eq('user_id', user.id).maybeSingle(),
        supabase.from('professional_profiles').select('user_id,display_name,role,specialization,workplace,bio,consultation_fee_minor,currency,accepts_video,average_rating,rating_count').order('average_rating',{ascending:false}).order('rating_count',{ascending:false}),
        supabase.from('professional_availability').select('*').eq('is_available', true).gte('starts_at', new Date().toISOString()).order('starts_at').limit(3000),
        supabase.from('appointments').select('id,user_id,title,doctor,appointment_date,appointment_time,appointment_status,appointment_kind,provider_id,duration_minutes,proposed_date,proposed_time,notes').or(`user_id.eq.${user.id},provider_id.eq.${user.id}`).order('appointment_date').limit(100),
      ]);
      if (applicationResult.error) throw applicationResult.error;
      if (directoryResult.error) throw directoryResult.error;
      if (slotResult.error) throw slotResult.error;
      if (bookingResult.error) throw bookingResult.error;
      const reviewedResult=await supabase.from('professional_reviews').select('appointment_id').eq('patient_id',user.id);
      if(reviewedResult.error) throw reviewedResult.error;
      const myApplication = applicationResult.data as Application | null;
      setApplication(myApplication); setDirectory((directoryResult.data ?? []) as Professional[]);
      setSlots((slotResult.data ?? []) as Slot[]); setBookings((bookingResult.data ?? []) as Booking[]);
      setReviewedAppointmentIds((reviewedResult.data??[]).map(r=>String(r.appointment_id)));
      if (myApplication) { setFee(String((directoryResult.data as Professional[] | null)?.find(p => p.user_id === user.id)?.consultation_fee_minor ? ((directoryResult.data as Professional[]).find(p => p.user_id === user.id)!.consultation_fee_minor / 100) : 0)); setVideoEnabled(Boolean((directoryResult.data as Professional[] | null)?.find(p => p.user_id === user.id)?.accepts_video)); }
      if (actualRole === 'admin') {
        const pendingResult = await supabase.from('professional_applications').select('*').eq('review_status','pending').order('submitted_at');
        if (pendingResult.error) throw pendingResult.error; setPending((pendingResult.data ?? []) as Application[]);
      } else setPending([]);
    } catch (e) {
      const message = e && typeof e === 'object' && 'message' in e && typeof (e as {message?:unknown}).message === 'string'
        ? (e as {message:string}).message
        : 'Could not load care services. Check your connection and sign-in, then retry.';
      console.error('Care services failed to load', e);
      setError(/schema cache|does not exist|relation .* not found/i.test(message) ? 'The appointment database migration is not installed in this Supabase project yet.' : message);
    } finally { refreshInFlight.current = false; setIsRefreshing(false); setBusy(false); }
  }, [user]);

  useEffect(() => {
    void refresh();
    const timer=window.setInterval(()=>void refresh(),30_000);
    return ()=>window.clearInterval(timer);
  }, [refresh]);
  const filtered = useMemo(() => directory.filter(p => p.user_id !== user?.id && (!search || `${p.display_name} ${p.specialization} ${p.workplace}`.toLowerCase().includes(search.toLowerCase())) && (!specialty || p.specialization.toLowerCase() === specialty.toLowerCase()) && (!openSlotsOnly || slots.some(slot=>slot.professional_id===p.user_id))), [directory, search, specialty, user?.id, openSlotsOnly, slots]);
  const specialties = useMemo(() => [...new Set(directory.map(p => p.specialization).filter(Boolean))].sort(), [directory]);
  const ownBookings = bookings.filter(b => b.provider_id === user?.id);
  const patientBookings = bookings.filter(b => b.provider_id && b.provider_id !== user?.id);
  const verifiedProvider = Boolean(application?.review_status === 'verified' && (role === 'doctor' || role === 'nurse'));

  async function book(slot: Slot, provider: Professional, kind: 'in_person'|'video') {
    if (!supabase || !user) return;
    setBusy(true);
    const start = new Date(slot.starts_at);
    const localId = -Date.now();
    const result = await supabase.from('appointments').insert({ user_id: user.id, local_id: localId, title: `${provider.role === 'doctor' ? 'Dr. ' : ''}${provider.display_name} consultation`, doctor: provider.display_name, location: provider.workplace || 'Aarogyam online', appointment_date: start.toISOString().slice(0,10), appointment_time: start.toISOString().slice(11,19), reminder_minutes: 60, provider_id: provider.user_id, appointment_kind: kind, duration_minutes: slot.slot_minutes, notes: bookingNote.trim() });
    setBusy(false);
    if (result.error) { onToast(result.error.message); return; }
    onToast('Request sent. The doctor will accept, decline, or suggest another time.'); setSelected(null); setConfirmSlot(null); setBookingNote(''); await refresh();
  }
  function requestPreferredTime(provider: Professional) {
    const start = new Date(requestedTime);
    if (!Number.isFinite(start.getTime()) || start <= new Date()) { onToast('Choose a future date and time.'); return; }
    setConfirmSlot({ id:`request-${Date.now()}`, professional_id:provider.user_id, starts_at:start.toISOString(), ends_at:new Date(start.getTime()+30*60_000).toISOString(), slot_minutes:30, is_available:true });
    setBookingKind('in_person');
  }
  async function changeStatus(id: string, status: 'confirmed'|'cancelled'|'completed') {
    if (!supabase) return; const { error: updateError } = await supabase.from('appointments').update({ appointment_status: status }).eq('id',id);
    if (updateError) onToast(updateError.message); else { onToast(`Appointment ${status}.`); await refresh(); }
  }
  async function suggestTime(appointmentId:string, providerId:string) {
    if(!supabase)return;
    const slot=slots.find(s=>s.id===alternativeSlot[appointmentId]&&s.professional_id===providerId);
    if(!slot){onToast('Choose one of your open appointment times.');return;}
    const start=new Date(slot.starts_at);
    const {error:e}=await supabase.from('appointments').update({proposed_date:start.toISOString().slice(0,10),proposed_time:start.toISOString().slice(11,19)}).eq('id',appointmentId);
    if(e)onToast(e.message);else{onToast('New time suggested. The patient needs to accept it.');await refresh();}
  }
  async function acceptSuggestedTime(booking:Booking) {
    if(!supabase||!booking.proposed_date||!booking.proposed_time)return;
    const {error:e}=await supabase.from('appointments').update({appointment_date:booking.proposed_date,appointment_time:booking.proposed_time,appointment_status:'confirmed'}).eq('id',booking.id);
    if(e)onToast(e.message);else{onToast('New appointment time confirmed.');await refresh();}
  }
  async function submitRating(booking:Booking,rating:number) {
    if(!supabase||!user)return;
    const {error:e}=await supabase.from('professional_reviews').insert({appointment_id:booking.id,patient_id:user.id,provider_id:booking.provider_id,rating});
    if(e)onToast(e.message);else{onToast('Thank you for rating your completed appointment.');await refresh();}
  }
  async function addAvailability() {
    if (!supabase || !user || !verifiedProvider) return;
    if (!availabilityDays.length) { onToast('Choose at least one working day.'); return; }
    const [startHour, startMinute] = availabilityStartTime.split(':').map(Number);
    const [endHour, endMinute] = availabilityEndTime.split(':').map(Number);
    const startMinutes = startHour * 60 + startMinute;
    const endMinutes = endHour * 60 + endMinute;
    if (!Number.isFinite(startMinutes) || !Number.isFinite(endMinutes) || endMinutes <= startMinutes) {
      onToast('Choose an end time later than the start time.'); return;
    }
    if (endMinutes - startMinutes < availabilityDuration) {
      onToast('The working hours must fit at least one appointment.'); return;
    }
    if (!directory.some(p => p.user_id === user.id)) {
      onToast('Your verified profile is not in the directory yet.'); return;
    }

    const now = new Date();
    const firstDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dayCount = availabilityWeeks * 7;
    const rows: { professional_id: string; starts_at: string; ends_at: string; slot_minutes: number; is_available: boolean }[] = [];
    for (let offset = 0; offset < dayCount; offset++) {
      const day = new Date(firstDay);
      day.setDate(firstDay.getDate() + offset);
      if (!availabilityDays.includes(day.getDay())) continue;
      for (let minutes = startMinutes; minutes + availabilityDuration <= endMinutes; minutes += availabilityDuration) {
        const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minutes / 60), minutes % 60);
        if (start <= now) continue;
        const end = new Date(start.getTime() + availabilityDuration * 60_000);
        rows.push({ professional_id: user.id, starts_at: start.toISOString(), ends_at: end.toISOString(), slot_minutes: availabilityDuration, is_available: true });
      }
    }
    if (!rows.length) { onToast('No future appointment times fit this schedule. Choose different days or hours.'); return; }

    setBusy(true);
    const { error: e } = await supabase.from('professional_availability').upsert(rows, { onConflict: 'professional_id,starts_at', ignoreDuplicates: true });
    setBusy(false);
    if (e) onToast(e.message);
    else { onToast(`Published ${rows.length} appointment times over the next ${availabilityWeeks} week${availabilityWeeks === 1 ? '' : 's'}.`); await refresh(); }
  }
  async function saveProfile() {
    if (!supabase || !user || !verifiedProvider) return;
    const dollars = Number(fee); if (!Number.isFinite(dollars) || dollars < 0) { onToast('Enter a valid consultation fee.'); return; }
    const { error: e } = await supabase.from('professional_profiles').update({ consultation_fee_minor:Math.round(dollars*100), accepts_video:videoEnabled, updated_at:new Date().toISOString() }).eq('user_id',user.id);
    if (e) onToast(e.message); else { onToast('Professional profile updated.'); await refresh(); }
  }
  async function review(app: Application, approved: boolean) {
    if (!supabase) return;
    setBusy(true);
    const { error: e } = await supabase.rpc('admin_review_professional',{target_user_id:app.user_id,approve:approved,note:null});
    setBusy(false); if (e) onToast(e.message); else { onToast(approved?'Professional verified.':'Application rejected.'); await refresh(); }
  }
  async function openCertificate(app: Application) {
    if (!supabase) return;
    const { data, error: e } = await supabase.storage.from('professional-certificates').createSignedUrl(app.certificate_path,60);
    if (e) onToast(e.message); else if(data?.signedUrl) window.open(data.signedUrl,'_blank','noopener,noreferrer');
  }
  async function joinVideo(appointmentId:string) {
    if (!supabase) return;
    setCallLoading(true);
    const {data,error:e}=await supabase.functions.invoke('appointment-video-token',{body:{appointmentId}});
    setCallLoading(false);
    if(e) { onToast(e.message); return; }
    if(data?.error) { onToast(data.error); return; }
    if(typeof data?.domain!=='string'||typeof data?.appId!=='string'||typeof data?.roomName!=='string'||typeof data?.jwt!=='string') { onToast('The secure video service returned an invalid response.'); return; }
    setVideoAccess({domain:data.domain,appId:data.appId,roomName:data.roomName,jwt:data.jwt});
  }

  if (error) return <div className="care-page"><h1>Appointments & care</h1><div className="care-notice"><CircleAlert /> <div><strong>We couldn’t load Care</strong><p>{error}</p></div></div><p className="care-muted">Check your connection and account, then retry. Only verified professionals are shown here.</p><button className="primary-button" onClick={()=>void refresh()} disabled={busy}>Try again</button></div>;
  if (busy && !role) return <div className="care-page"><h1>Appointments & care</h1><p>Loading account and appointment details…</p></div>;
  return <div className="care-page">
    <header className="care-heading"><div><span className="care-kicker"><Stethoscope size={16}/> AROGYAM CARE</span><h1>Appointments</h1><p>Find verified care professionals and manage consultations.</p></div><button className="care-refresh" onClick={()=>void refresh()} disabled={isRefreshing} aria-live="polite"><RefreshCw size={16} className={isRefreshing?'care-refresh-icon is-spinning':'care-refresh-icon'}/>{isRefreshing?'Refreshing…':'Refresh'}</button></header>
    <div className="care-notice"><CircleAlert/><div><strong>For urgent or emergency needs, contact local emergency services.</strong><p>Online appointments do not replace emergency medical care.</p></div></div>
    {role === 'admin' && <section className="care-section"><h2>Professional verification <span>{pending.length} pending</span></h2>{pending.length===0?<p className="care-muted">No applications waiting for review.</p>:pending.map(app=><article className="care-card" key={app.user_id}><strong>{app.full_name}</strong><p>{app.role} · {app.specialization} · Reg. {app.registration_number}</p><p>{app.workplace}</p><div className="care-actions"><button onClick={()=>void openCertificate(app)}>Review certificate</button><button className="care-primary" disabled={busy} onClick={()=>void review(app,true)}>Verify</button><button onClick={()=>void review(app,false)}>Reject</button></div></article>)}</section>}
    {(role==='doctor'||role==='nurse') && <section className="care-section"><h2>Professional workspace</h2>{application?.review_status==='pending'?<div className="care-notice"><Clock3/><div><strong>Verification pending</strong><p>Professional tools and appointment booking stay locked until an admin verifies your registration certificate.</p></div></div>:application?.review_status==='rejected'?<div className="care-notice"><CircleAlert/><div><strong>Application needs attention</strong><p>{application.review_note||'Your application was not approved. Contact support for next steps.'}</p></div></div>:verifiedProvider?<><div className="care-card"><div className="care-row"><strong><ShieldCheck size={18}/> Verified {application?.role}</strong><label>Fee (INR)<input type="number" min="0" value={fee} onChange={e=>setFee(e.target.value)}/></label></div><label className="care-check"><input type="checkbox" checked={videoEnabled} onChange={e=>setVideoEnabled(e.target.checked)}/> Accept video appointments</label><button className="care-primary" onClick={()=>void saveProfile()}>Save professional profile</button></div><div className="care-card care-schedule"><div className="care-schedule-heading"><div><strong>Weekly appointment hours</strong><p>Choose the days and hours patients can request. Aarogyam creates bookable slots in your local time.</p></div><Clock3 size={20}/></div><fieldset className="care-weekdays"><legend>Working days</legend>{[{day:1,label:'Mon'},{day:2,label:'Tue'},{day:3,label:'Wed'},{day:4,label:'Thu'},{day:5,label:'Fri'},{day:6,label:'Sat'},{day:0,label:'Sun'}].map(({day,label})=><button type="button" key={day} className={availabilityDays.includes(day)?'selected':''} aria-pressed={availabilityDays.includes(day)} onClick={()=>setAvailabilityDays(current=>current.includes(day)?current.filter(value=>value!==day):[...current,day])}>{label}</button>)}</fieldset><div className="care-schedule-fields"><label>Start time<input type="time" value={availabilityStartTime} onChange={e=>setAvailabilityStartTime(e.target.value)}/></label><label>End time<input type="time" value={availabilityEndTime} onChange={e=>setAvailabilityEndTime(e.target.value)}/></label><label>Appointment length<select value={availabilityDuration} onChange={e=>setAvailabilityDuration(Number(e.target.value))}><option value={15}>15 minutes</option><option value={30}>30 minutes</option><option value={45}>45 minutes</option><option value={60}>60 minutes</option></select></label><label>Publish ahead<select value={availabilityWeeks} onChange={e=>setAvailabilityWeeks(Number(e.target.value))}><option value={1}>1 week</option><option value={2}>2 weeks</option><option value={4}>4 weeks</option></select></label></div><p className="care-schedule-note">Existing appointment times are kept. Patients can request these slots, and you confirm or suggest another time.</p><button className="care-primary care-schedule-submit" disabled={busy} onClick={()=>void addAvailability()}>{busy?'Publishing…':'Publish availability'}</button></div><h3>Patient requests</h3>{ownBookings.length?ownBookings.map(b=><article className="care-card" key={b.id}><strong>{b.title}</strong><p>{bookedDateLabel(b.appointment_date,b.appointment_time)} · {b.appointment_kind} · {b.appointment_status}</p>{b.notes&&<p>Patient note: {b.notes}</p>}{b.proposed_date&&<p>Waiting for patient to respond to suggested time: {dateLabel(`${b.proposed_date}T${b.proposed_time}Z`)}</p>}<div className="care-actions">{b.appointment_status==='requested'&&!b.proposed_date&&<button className="care-primary" onClick={()=>void changeStatus(b.id,'confirmed')}>Accept requested time</button>}{b.appointment_status==='requested'&&!b.proposed_date&&<button onClick={()=>void changeStatus(b.id,'cancelled')}>Decline</button>}{b.appointment_status==='requested'&&<><select aria-label="Suggest an alternate time" value={alternativeSlot[b.id]||''} onChange={e=>setAlternativeSlot(old=>({...old,[b.id]:e.target.value}))}><option value="">Suggest a different time…</option>{slots.filter(s=>s.professional_id===user?.id).map(s=><option key={s.id} value={s.id}>{dateLabel(s.starts_at)}</option>)}</select><button disabled={!alternativeSlot[b.id]} onClick={()=>void suggestTime(b.id,user!.id)}>{b.proposed_date?'Change suggestion':'Suggest new time'}</button></>}{b.appointment_status==='confirmed'&&<>{b.appointment_kind==='video'&&<button className="care-primary" disabled={callLoading} onClick={()=>void joinVideo(b.id)}>Join consultation</button>}<button onClick={()=>void changeStatus(b.id,'completed')}>Mark completed</button></>}</div></article>):<p className="care-muted">No appointment requests yet.</p>}</>:null}</section>}
    {(role==='patient'||role==='citizen'||!role) && <section className="care-section"><div className="care-directory-title"><div><span className="care-kicker">VERIFIED CARE</span><h2>Find your doctor</h2><p>Browse trusted professionals, compare ratings, then request a time.</p></div><span className="care-sort-note">Top rated first</span></div><div className="care-filters"><label className="care-search"><Search size={18}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search doctor, specialty, or clinic"/></label><select value={specialty} onChange={e=>setSpecialty(e.target.value)} aria-label="Filter by specialization"><option value="">All specialties</option>{specialties.map(s=><option key={s}>{s}</option>)}</select></div><div className="care-filter-chips"><button className={!specialty?'active':''} onClick={()=>setSpecialty('')}>All care</button>{specialties.slice(0,5).map(s=><button className={specialty===s?'active':''} key={s} onClick={()=>setSpecialty(specialty===s?'':s)}>{s}</button>)}<label><input type="checkbox" checked={openSlotsOnly} onChange={e=>setOpenSlotsOnly(e.target.checked)}/> Has open times</label></div>{filtered.length?filtered.map(p=><article className="care-card care-provider-card" key={p.user_id}><div className="care-provider-top"><div className="care-provider-avatar" aria-hidden="true">{p.display_name.trim().slice(0,1).toUpperCase()}</div><div className="care-provider-identity"><strong>{p.role==='doctor'?'Dr. ':''}{p.display_name}</strong><p>{p.specialization||'General care'}{p.workplace?` · ${p.workplace}`:''}</p></div><span className="care-verified"><ShieldCheck size={15}/> Verified</span></div><div className="care-provider-meta"><span className="care-rating">★ {Number(p.average_rating||0).toFixed(1)}</span><span>{p.rating_count?`${p.rating_count} ratings`:'New profile'}</span><span>{p.accepts_video?'Video + in person':'In person'}</span><span>{p.currency} {(p.consultation_fee_minor/100).toFixed(2)}</span></div>{p.bio&&<p className="care-provider-bio">{p.bio}</p>}<button className="care-primary" onClick={()=>{setSelected(selected?.user_id===p.user_id?null:p);setBookingKind('in_person');setConfirmSlot(null)}}>{selected?.user_id===p.user_id?'Hide available times':'View profile & times'}</button>{selected?.user_id===p.user_id&&<div className="care-slot-list"><label>What would you like the clinician to know? <span className="care-muted">Optional</span><textarea value={bookingNote} maxLength={1000} onChange={e=>setBookingNote(e.target.value)} placeholder="Add a short note for your appointment request."/></label><strong className="care-slot-heading">Available times</strong>{slots.filter(s=>s.professional_id===p.user_id).length?slots.filter(s=>s.professional_id===p.user_id).map(s=><button key={s.id} disabled={busy} onClick={()=>{setConfirmSlot(s);setBookingKind('in_person')}}><CalendarDays size={16}/>{dateLabel(s.starts_at)} <span>Choose</span></button>):<p className="care-muted">This clinician has not published appointment times yet. You can still request a time below.</p>}<div className="care-request-time"><strong>Request a time</strong><label>Preferred date and time<input type="datetime-local" min={localDateTimeInput(new Date())} value={requestedTime} onChange={e=>setRequestedTime(e.target.value)}/></label><p className="care-muted">The clinician will decide whether to accept it or suggest another time.</p><button className="care-primary" disabled={busy} onClick={()=>requestPreferredTime(p)}><CalendarDays size={16}/> Request this time</button></div></div>}</article>):<div className="care-empty-state"><Stethoscope size={27}/><strong>{directory.length?'No professionals match these filters':'No verified professionals listed yet'}</strong><p>{directory.length?'Clear your search or specialty filter to see more providers.':'Verified doctors and nurses will appear here when their profiles and availability are published.'}</p>{(search||specialty||openSlotsOnly)&&<button onClick={()=>{setSearch('');setSpecialty('');setOpenSlotsOnly(false)}}>Clear filters</button>}</div>}</section>}
    {(role==='patient'||role==='citizen'||!role)&&<section className="care-section"><h2>Your appointments</h2>{patientBookings.length?patientBookings.map(b=><article className="care-card" key={b.id}><strong>{b.title}</strong><p>{bookedDateLabel(b.appointment_date,b.appointment_time)} · {b.appointment_kind}</p><span className="care-status">{b.proposed_date?'Time change proposed':b.appointment_status}</span>{b.proposed_date&&<div><p>The professional suggested {bookedDateLabel(b.proposed_date,b.proposed_time||'00:00:00')}</p><div className="care-actions"><button className="care-primary" onClick={()=>void acceptSuggestedTime(b)}>Accept new time</button><button onClick={()=>void changeStatus(b.id,'cancelled')}>Decline and cancel</button></div></div>}{b.appointment_status==='requested'&&!b.proposed_date&&<button onClick={()=>void changeStatus(b.id,'cancelled')}>Cancel request</button>}{b.appointment_status==='confirmed'&&b.appointment_kind==='video'&&<button className="care-primary" disabled={callLoading} onClick={()=>void joinVideo(b.id)}>Join video consultation</button>}{b.appointment_status==='completed'&&!reviewedAppointmentIds.includes(b.id)&&<div className="care-actions"><span>Rate this appointment:</span>{[1,2,3,4,5].map(n=><button key={n} className="care-star" aria-label={`Rate ${n} out of 5`} onClick={()=>void submitRating(b,n)}>★ {n}</button>)}</div>}</article>):<p className="care-muted">Your upcoming and past professional appointments will appear here.</p>}</section>}
    {application&&role!=='admin'&&<p className="care-muted">Professional application: {application.review_status}. Your registration certificate is kept private for administrator review.</p>}
    {confirmSlot&&selected&&<div className="care-confirm-backdrop"><section className="care-confirm-sheet" role="dialog" aria-modal="true" aria-labelledby="care-confirm-title"><button className="care-confirm-close" aria-label="Close booking details" onClick={()=>setConfirmSlot(null)}>×</button><span className="care-kicker">REQUEST AN APPOINTMENT</span><h2 id="care-confirm-title">Review your request</h2><p><strong>{selected.role==='doctor'?'Dr. ':''}{selected.display_name}</strong> · {selected.specialization||'General care'}</p><p><CalendarDays size={16}/> {dateLabel(confirmSlot.starts_at)}</p><fieldset><legend>Consultation type</legend><label><input type="radio" name="appointment-kind" value="in_person" checked={bookingKind==='in_person'} onChange={()=>setBookingKind('in_person')}/> In person</label>{selected.accepts_video&&<label><input type="radio" name="appointment-kind" value="video" checked={bookingKind==='video'} onChange={()=>setBookingKind('video')}/> Video consultation</label>}</fieldset><label className="care-confirm-note">Note for the clinician<textarea value={bookingNote} maxLength={1000} onChange={e=>setBookingNote(e.target.value)} placeholder="Optional"/></label><p className="care-confirm-fee">Consultation fee: {selected.currency} {(selected.consultation_fee_minor/100).toFixed(2)}</p><p className="care-muted">This sends a request. Your appointment is scheduled after the clinician confirms this time or you accept a suggested time.</p><button className="care-primary care-confirm-submit" disabled={busy} onClick={()=>void book(confirmSlot,selected,bookingKind)}>{busy?'Sending…':'Send appointment request'}</button></section></div>}
    {videoAccess&&<JitsiCall access={videoAccess} onClose={closeVideo}/>}
  </div>;
}

function JitsiCall({access,onClose}:{access:VideoAccess;onClose:()=>void}) {
  const [consented,setConsented]=useState(false); const [status,setStatus]=useState('Consent is required before joining.'); const [joining,setJoining]=useState(false);
  const [seconds,setSeconds]=useState(0);
  const [container,setContainer]=useState<HTMLDivElement|null>(null);
  useEffect(()=>{ if(!consented||!container)return; let frame:JitsiFrame|undefined; let canceled=false;let timer:number|undefined;let joinedAt=0;
    const start=async()=>{setJoining(true);setStatus('Connecting securely…');try{
      if(!(window as Window&{JitsiMeetExternalAPI?:new(domain:string,opts:Record<string,unknown>)=>JitsiFrame}).JitsiMeetExternalAPI){
        await new Promise<void>((resolve,reject)=>{const script=document.createElement('script');script.src=`https://${access.domain}/${access.appId}/external_api.js`;script.async=true;script.onload=()=>resolve();script.onerror=()=>reject(new Error('Could not load the video calling service. Check your connection.'));document.head.appendChild(script);});
      }
      if(canceled)return; const Jitsi=(window as Window&{JitsiMeetExternalAPI?:new(domain:string,opts:Record<string,unknown>)=>JitsiFrame}).JitsiMeetExternalAPI;
      if(!Jitsi)throw new Error('Video calling is not available in this browser.');
      frame=new Jitsi(access.domain,{roomName:access.roomName,jwt:access.jwt,parentNode:container,width:'100%',height:'70vh',configOverwrite:{prejoinConfig:{enabled:true},startWithAudioMuted:false,startWithVideoMuted:false,disableDeepLinking:true},interfaceConfigOverwrite:{TOOLBAR_BUTTONS:['microphone','camera','closedcaptions','desktop','fullscreen','hangup','chat','raisehand','videoquality','filmstrip','tileview','settings']}});
      frame.addListener('videoConferenceJoined',()=>{joinedAt=Date.now();setStatus('Connected. Microphone and camera controls are in the call.');timer=window.setInterval(()=>setSeconds(Math.floor((Date.now()-joinedAt)/1000)),1000);});
      frame.addListener('videoConferenceLeft',onClose);
    }catch(e){if(!canceled)setStatus(e instanceof Error?e.message:'Could not join this appointment.');}finally{if(!canceled)setJoining(false);}};
    void start(); return()=>{canceled=true;if(timer)window.clearInterval(timer);frame?.dispose();};
  },[access,consented,container,onClose]);
  const callDuration=`${Math.floor(seconds/60).toString().padStart(2,'0')}:${(seconds%60).toString().padStart(2,'0')}`;
  return <div className="care-video-backdrop"><section className="care-video-dialog"><header><strong>Private video consultation</strong><button onClick={onClose} aria-label="Close consultation">Close</button></header><p>Video is provided by 8x8 JaaS. When you join, your live audio and video are sent to 8x8 to connect this call. Aarogyam does not record the call. Use a private space and leave whenever you need to.</p>{!consented?<label className="care-check"><input type="checkbox" checked={consented} onChange={e=>setConsented(e.target.checked)}/> I understand and consent to start this audio/video consultation using 8x8.</label>:<div ref={setContainer} className="care-video-frame"/>}<p className="care-muted">{joining?'Connecting…':status}{seconds>0&&` · Call ${callDuration}`}</p><button className="care-primary" onClick={onClose}>{joining?'Cancel joining':'Leave consultation'}</button></section></div>;
}
