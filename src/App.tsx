import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import {
  Activity, AlarmClock, Apple, ArrowRight, Bell, Bluetooth, CalendarDays, CalendarPlus, Check, ChevronRight, CircleHelp, Cloud, Stethoscope,
  Droplets, HeartPulse, Hospital, Languages, Leaf, MapPin, Menu, Mic, MoreHorizontal, Pause, Phone,
  Play, Plus, Settings, ShieldAlert, Sparkles, Sun, Target, Trash2, Utensils,
  Watch, Weight, X, Zap, Save, RotateCcw, LogOut
} from 'lucide-react';
import { connectBand } from '@/lib/bluetooth';
import { deleteCloudRecord, loadCloudData, saveCloudData, type CloudDailyHealth } from '@/lib/cloud-sync';
import { supabase } from '@/lib/supabase';
import CloudAccountModal from '@/components/CloudAccountModal';
import CarePortal from '@/components/CarePortal';
import PhoneAuthScreen from '@/components/PhoneAuthScreen';
import SplashScreen from '@/components/SplashScreen';
import { isNativeAndroid, isNativeIOS, listenForPhoneSteps, listenForPhoneWater, startPhoneStepTracking, updatePhoneWidget } from '@/lib/phone-health';
import { Language, t, ui } from '@/i18n';
import {
  startAlarmSound, stopAlarmSound,
  triggerVibration, requestNotificationPermission, triggerSystemNotification
} from '@/lib/alarm';
import {
  createMedicineNotificationChannel,
  requestNativeNotificationPermission,
  scheduleMedicineNotification,
  scheduleTestNotification,
  cancelMedicineNotification,
  scheduleAppointmentNotifications,
  cancelAppointmentNotifications,
  rescheduleMedicineNotifications,
  cancelAllMedicineNotifications,
  listenForNotificationTap,
} from '@/lib/notifications';

type Tab = 'home' | 'medicines' | 'health' | 'care' | 'ai' | 'more';
type Profile = { name: string; age: string; gender: string; height: string; weight: string; conditions: string[]; food: string; steps: number; water: number; nominee: string; relationship: string; phone: string };
type Medicine = { id: number; name: string; dosage: string; time: string; food: string; scheduleDays: number[]; paused: boolean; taken: boolean };
type Appointment = { id: number; title: string; doctor: string; location: string; date: string; time: string; notes: string; reminderMinutes: number };
type LangProps = { language: Language };

function localDayKey() { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; }
function savedWaterToday() {
  try { const saved = JSON.parse(localStorage.getItem('arogyam-water') || 'null') as { date?: string; amount?: number } | null; return saved?.date === localDayKey() ? Math.max(0, Number(saved.amount) || 0) : 0; }
  catch { return 0; }
}
function savedProfile(): Profile | null {
  try {
    if (typeof window !== 'undefined' && (window.location.search.includes('reset') || window.location.search.includes('setup'))) { localStorage.removeItem('arogyam-profile'); return null; }
    const parsed = JSON.parse(localStorage.getItem('arogyam-profile') || 'null') as Partial<Profile> | null;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.name !== 'string') return null;
    if (parsed.name === 'Aarav' && parsed.nominee === 'Priya Sharma') return null;
    return { ...defaultProfile, ...parsed, conditions: Array.isArray(parsed.conditions) ? parsed.conditions.filter((item): item is string => typeof item === 'string') : [], steps: Number(parsed.steps) || 10000 };
  } catch { return null; }
}
function savedMedicines(): Medicine[] {
  try {
    const parsed = JSON.parse(localStorage.getItem('arogyam-medicines') || '[]') as (Partial<Medicine> & { scheduleDays?: unknown })[];
    if (!Array.isArray(parsed)) return initialMedicines;
    const wasDemoData = parsed.length === 2 && parsed.some((medicine) => medicine.name === 'Metformin') && parsed.some((medicine) => medicine.name === 'Vitamin D3');
    if (wasDemoData) return initialMedicines;
    return parsed.filter((medicine): medicine is Partial<Medicine> & { id: number; name: string; time: string } => Number.isSafeInteger(medicine?.id) && typeof medicine.name === 'string' && typeof medicine.time === 'string')
      .map((medicine) => ({ ...medicine, id: medicine.id, name: medicine.name, time: medicine.time, dosage: typeof medicine.dosage === 'string' ? medicine.dosage : '', food: typeof medicine.food === 'string' ? medicine.food : 'Any time', paused: medicine.paused === true, taken: medicine.taken === true, scheduleDays: Array.isArray(medicine.scheduleDays) ? [...new Set(medicine.scheduleDays.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6))] : [0, 1, 2, 3, 4, 5, 6] }));
  } catch { return initialMedicines; }
}

const defaultProfile: Profile = { name: '', age: '', gender: '', height: '', weight: '', conditions: [], food: '', steps: 0, water: 0, nominee: '', relationship: '', phone: '' };
const initialMedicines: Medicine[] = [];
const commonConditions = [
  'Diabetes', 'High blood pressure', 'Low blood pressure', 'Heart disease', 'High cholesterol', 'Asthma', 'COPD', 'Thyroid disease', 'Hypothyroidism', 'Hyperthyroidism', 'Arthritis', 'Osteoarthritis', 'Rheumatoid arthritis', 'Osteoporosis', 'Migraine', 'Epilepsy', 'Stroke', 'Kidney disease', 'Chronic kidney disease', 'Liver disease', 'Fatty liver', 'Cancer', 'Anemia', 'Obesity', 'Depression', 'Anxiety', 'Bipolar disorder', 'Sleep apnea', 'GERD / acid reflux', 'Ulcer', 'IBS', 'Crohn’s disease', 'Celiac disease', 'PCOS', 'Endometriosis', 'Pregnancy', 'Allergies', 'Eczema', 'Psoriasis', 'Glaucoma', 'Hearing loss', 'Back pain', 'Chronic pain', 'Dementia', 'Parkinson’s disease', 'Multiple sclerosis', 'HIV', 'Tuberculosis', 'Hepatitis', 'Long COVID', 'Other', 'None',
];

function ConditionPicker({ language, value, onChange }: { language: Language; value: string[]; onChange: (conditions: string[]) => void }) {
  const [query, setQuery] = useState('');
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const matches = commonConditions.filter((condition) =>
    condition !== 'None' && !value.includes(condition) && `${condition} ${ui(language, condition)}`.toLocaleLowerCase().includes(normalizedQuery),
  ).slice(0, 12);
  const toggle = (condition: string) => {
    if (condition === 'None') { onChange(value.includes('None') ? [] : ['None']); return; }
    const withoutNone = value.filter((item) => item !== 'None');
    onChange(withoutNone.includes(condition) ? withoutNone.filter((item) => item !== condition) : [...withoutNone, condition]);
  };
  const addCustom = () => {
    const condition = query.trim();
    if (!condition) return;
    onChange([...value.filter((item) => item !== 'None' && item.toLocaleLowerCase() !== condition.toLocaleLowerCase()), condition]);
    setQuery('');
  };
  return <div className="condition-picker">
    <button type="button" className={`choice condition-none-choice ${value.includes('None') ? 'selected' : ''}`} aria-pressed={value.includes('None')} onClick={() => toggle('None')}>{ui(language, 'None')}</button>
    <input type="search" value={query} placeholder={ui(language, 'Search or add a condition')} onChange={(event) => setQuery(event.target.value)} aria-label={ui(language, 'Search or add a condition')} />
    {value.some((condition) => condition !== 'None') && <div className="selected-conditions"><strong>{ui(language, 'Selected')}</strong><div className="choice-grid">{value.filter((condition) => condition !== 'None').map((condition) => <button type="button" key={condition} className="choice selected" onClick={() => toggle(condition)}><X size={15} />{ui(language, condition)}</button>)}</div></div>}
    <div className="choice-grid">{matches.map((condition) => <button type="button" key={condition} className="choice" onClick={() => toggle(condition)}>{ui(language, condition)}</button>)}</div>
    {normalizedQuery && !commonConditions.some((condition) => condition.toLocaleLowerCase() === normalizedQuery) && <button type="button" className="outline-button" onClick={addCustom}>{ui(language, 'Add custom condition')}: “{query.trim()}”</button>}
  </div>;
}

function profileNeedsDetails(profile: Profile): boolean {
  return !profile.name.trim() || !profile.age || !profile.gender || !profile.height || !profile.weight || profile.conditions.length === 0 || !profile.food;
}

function speak(text: string): void { if ('speechSynthesis' in window) { window.speechSynthesis.cancel(); window.speechSynthesis.speak(new SpeechSynthesisUtterance(text)); } }
function formatTime(time: string): string { const [hourString, minute] = time.split(':'); const hour = Number(hourString); return `${hour % 12 || 12}:${minute} ${hour >= 12 ? 'PM' : 'AM'}`; }
function formatScheduleDays(language: Language, days: number[]): string {
  const names = language === 'hi' ? ['सोम', 'मंगल', 'बुध', 'गुरु', 'शुक्र', 'शनि', 'रवि'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return days.length === 7 ? ui(language, 'Every day') : days.map((day) => names[day]).filter(Boolean).join(', ') || ui(language, 'No days selected');
}

function mergeLocalRecords<T extends { id: number }>(device: T[], cloud: T[]): T[] {
  const merged = [...cloud];
  const ids = new Set(cloud.map((item) => item.id));
  let nextId = Math.max(Date.now(), ...Array.from(ids, (id) => id + 1));
  for (const item of device) {
    const existing = merged.find((candidate) => candidate.id === item.id);
    if (!existing) { merged.push(item); ids.add(item.id); continue; }
    if (JSON.stringify(existing) === JSON.stringify(item)) continue;
    while (ids.has(nextId)) nextId += 1;
    merged.push({ ...item, id: nextId });
    ids.add(nextId);
    nextId += 1;
  }
  return merged.sort((a, b) => a.id - b.id);
}

function mergeProfileData(device: Profile, cloud: Profile): Profile {
  return {
    name: device.name || cloud.name, age: device.age || cloud.age, gender: device.gender || cloud.gender,
    height: device.height || cloud.height, weight: device.weight || cloud.weight,
    conditions: [...new Set([...cloud.conditions, ...device.conditions])], food: device.food || cloud.food,
    steps: device.steps || cloud.steps || 10000, water: device.water || cloud.water,
    nominee: device.nominee || cloud.nominee, relationship: device.relationship || cloud.relationship,
    phone: device.phone || cloud.phone,
  };
}

const IconButton = ({ label, children, onClick }: { label: string; children: React.ReactNode; onClick?: () => void }) => <button className="icon-button" aria-label={label} onClick={onClick}>{children}</button>;
const ProgressRing = ({ value, color, icon: Icon, label }: { value: number; color: string; icon: typeof Droplets; label: string }) => <div className="ring-card"><div className="ring" style={{ '--progress': `${Math.min(value, 100)}%`, '--ring-color': color } as React.CSSProperties}><div className="ring-inner"><Icon size={20} /></div></div><strong>{Math.round(value)}%</strong><span>{label}</span></div>;

function UnitSelect<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return <label className="unit-select"><span>{label}</span><select value={value} onChange={(event) => onChange(event.target.value as T)}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
}

function Setup({ language, onComplete }: { language: Language; onComplete: (profile: Profile) => void }) {
  const [step, setStep] = useState(0); const [profile, setProfile] = useState<Profile>(defaultProfile);
  const [heightUnit, setHeightUnit] = useState<'cm' | 'ft'>('cm');
  const [waterUnit, setWaterUnit] = useState<'ml' | 'L'>('L');
  const fields = [
    { key: 'name', title: t(language, 'name'), value: profile.name, placeholder: ui(language, 'Your name'), type: 'text' },
    { key: 'age', title: t(language, 'age'), value: profile.age, placeholder: ui(language, 'Age in years'), type: 'number', unit: ui(language, 'years') },
    { key: 'gender', title: t(language, 'gender'), value: profile.gender, placeholder: ui(language, 'Choose one'), type: 'choice', options: ['Female', 'Male', 'Other'] },
    { key: 'height', title: t(language, 'height'), value: profile.height, placeholder: ui(language, 'e.g. 170'), type: 'number' },
    { key: 'weight', title: t(language, 'weight'), value: profile.weight, placeholder: ui(language, 'Weight in kg'), type: 'number', unit: ui(language, 'kg') },
    { key: 'conditions', title: t(language, 'conditions'), value: profile.conditions, placeholder: ui(language, 'Choose all that apply'), type: 'conditions' },
    { key: 'food', title: t(language, 'food'), value: profile.food, placeholder: ui(language, 'Choose one'), type: 'choice', options: ['Vegetarian', 'Non-vegetarian', 'Vegan'] },
    { key: 'steps', title: t(language, 'stepsGoal'), value: String(profile.steps || 10000), placeholder: ui(language, 'Recommended minimum 10000'), type: 'number', unit: ui(language, 'steps') },
    { key: 'water', title: t(language, 'waterGoal'), value: profile.water ? String(waterUnit === 'L' ? profile.water / 1000 : profile.water) : '', placeholder: ui(language, waterUnit === 'L' ? 'e.g. 2 or 2.5' : 'e.g. 2000'), type: 'number' },
    { key: 'nominee', title: t(language, 'nominee'), value: profile.nominee, placeholder: ui(language, 'Name of someone we can call'), type: 'text' },
    { key: 'relationship', title: t(language, 'relationship'), value: profile.relationship, placeholder: ui(language, 'For example daughter'), type: 'text' },
    { key: 'phone', title: t(language, 'phone'), value: profile.phone, placeholder: ui(language, 'Phone number'), type: 'tel' },
  ] as const;
  const field = fields[step];
  const setValue = (value: string) => setProfile((current) => ({ ...current, [field.key]: field.key === 'steps' ? Number(value) : field.key === 'water' ? Math.round(Number(value || 0) * (waterUnit === 'L' ? 1000 : 1)) : value } as Profile));
  const heightInches = Math.round((Number(profile.height) || 0) / 2.54);
  const heightFeet = Math.floor(heightInches / 12);
  const heightRemainderInches = heightInches % 12;
  const setHeightPart = (part: 'feet' | 'inches', value: string) => {
    const feet = part === 'feet' ? Number(value || 0) : heightFeet;
    const inches = part === 'inches' ? Number(value || 0) : heightRemainderInches;
    const total = feet * 12 + inches;
    setProfile((current) => ({ ...current, height: value === '' && (part === 'feet' ? !heightRemainderInches : !heightFeet) ? '' : String(Math.round(total * 2.54)) }));
  };
  const finish = () => { const completedProfile = { ...profile, steps: profile.steps || 10000 }; localStorage.setItem('arogyam-profile', JSON.stringify(completedProfile)); onComplete(completedProfile); };
  return <div className="setup-page"><div className="setup-top"><img src="/IMG_1169.jpg" alt="Arogyam" /><div className="step-count">{step + 1} / {fields.length}</div></div><div className="setup-progress"><span style={{ width: `${((step + 1) / fields.length) * 100}%` }} /></div><main className="setup-content"><span className="eyebrow"><Leaf size={16} /> AROGYAM</span><h1>{t(language, 'setupTitle')}</h1><p className="muted">{t(language, 'setupSub')}</p><section className="question-card"><h2>{field.title}</h2>{field.key === 'conditions' ? <ConditionPicker language={language} value={profile.conditions} onChange={(conditions) => setProfile((current) => ({ ...current, conditions }))} /> : field.type === 'choice' ? <div className="choice-grid">{field.options?.map((option) => <button key={option} className={`choice ${field.value === option ? 'selected' : ''}`} onClick={() => setValue(option)}>{field.value === option && <Check size={18} />}{ui(language, option)}</button>)}</div> : field.key === 'height' ? <div className="unit-entry"><UnitSelect label={ui(language, 'Height unit')} value={heightUnit} options={[{ value: 'cm', label: ui(language, 'Centimeters (cm)') }, { value: 'ft', label: ui(language, 'Feet & inches') }]} onChange={setHeightUnit} />{heightUnit === 'cm' ? <div className="input-unit-wrap"><input autoFocus value={profile.height} placeholder={ui(language, 'e.g. 170')} type="number" min="1" step="1" onChange={(event) => setProfile((current) => ({ ...current, height: event.target.value }))} /><span className="input-unit-badge">cm</span></div> : <div className="measurement-pair"><label><span>{ui(language, 'Feet')}</span><input autoFocus type="number" min="0" max="8" step="1" value={profile.height ? String(heightFeet) : ''} placeholder="5" onChange={(event) => setHeightPart('feet', event.target.value)} /></label><label><span>{ui(language, 'Inches')}</span><input type="number" min="0" max="11" step="1" value={profile.height ? String(heightRemainderInches) : ''} placeholder="6" onChange={(event) => setHeightPart('inches', event.target.value)} /></label></div>}<p className="unit-hint">{ui(language, 'Height conversion hint')}</p></div> : field.key === 'water' ? <div className="unit-entry"><UnitSelect label={ui(language, 'Water unit')} value={waterUnit} options={[{ value: 'ml', label: ui(language, 'Millilitres (ml)') }, { value: 'L', label: ui(language, 'Litres (L)') }]} onChange={setWaterUnit} /><div className="input-unit-wrap"><input autoFocus value={field.value} placeholder={field.placeholder} type="number" min="0" step={waterUnit === 'L' ? '0.1' : '50'} onChange={(event) => setValue(event.target.value)} /><span className="input-unit-badge">{waterUnit}</span></div><p className="unit-hint">{ui(language, 'Water conversion hint')}</p></div> : ('unit' in field && field.unit ? <div className="input-unit-wrap"><input autoFocus value={field.value} placeholder={field.placeholder} type={field.type} onChange={(event) => setValue(event.target.value)} /><span className="input-unit-badge">{field.unit}</span></div> : <input autoFocus value={field.value} placeholder={field.placeholder} type={field.type} onChange={(event) => setValue(event.target.value)} />)}<p className="helper"><ShieldAlert size={16} /> {ui(language, 'Your answers are saved to your account.')}</p></section><button className="primary-button full" onClick={() => step < fields.length - 1 ? setStep(step + 1) : finish()}>{step < fields.length - 1 ? t(language, 'continue') : t(language, 'save')}<ArrowRight size={20} /></button><button className="text-button" onClick={finish}>{t(language, 'skip')}</button></main></div>;
}

function App() {
  const [language, setLanguage] = useState<Language>(() => (localStorage.getItem('arogyam-language') as Language) || 'en');
  const [profile, setProfile] = useState<Profile | null>(savedProfile);
  const [tab, setTab] = useState<Tab>('home'); const [largeText, setLargeText] = useState(() => localStorage.getItem('arogyam-large-text') === '1'); const [medicines, setMedicines] = useState<Medicine[]>(savedMedicines);
  const [appointments, setAppointments] = useState<Appointment[]>(() => { try { const saved = JSON.parse(localStorage.getItem('arogyam-appointments') || '[]') as Partial<Appointment>[]; return saved.map((item) => ({ ...item, id: Number(item.id), title: item.title ?? '', doctor: item.doctor ?? '', location: item.location ?? '', date: item.date ?? '', time: item.time ?? '09:00', notes: item.notes ?? '', reminderMinutes: Number(item.reminderMinutes ?? 60) })) as Appointment[]; } catch { return []; } });
  const [showAdd, setShowAdd] = useState(false); const [showEmergency, setShowEmergency] = useState(false); const [showProfileEdit, setShowProfileEdit] = useState(false); const [showProfilePrompt, setShowProfilePrompt] = useState(false); const [showAppointments, setShowAppointments] = useState(false);
  const [bandConnected, setBandConnected] = useState(false); const [bandSetup, setBandSetup] = useState(false);
  const bandConnectedRef = useRef(false);
  const bandDisconnectRef = useRef<(() => void) | null>(null);
  const [waterToday, setWaterToday] = useState(savedWaterToday); const [stepsToday, setStepsToday] = useState(0);
  const [stepSource, setStepSource] = useState<'checking' | 'phone' | 'band' | 'unavailable'>('checking');
  const [phoneReady, setPhoneReady] = useState(false);
  const [heartRate, setHeartRate] = useState(0); const [bloodPressure, setBloodPressure] = useState('0/0'); const [temperature, setTemperature] = useState('0');
  const [sleepToday, setSleepToday] = useState<number | null>(null); const [distanceToday, setDistanceToday] = useState<number | null>(null);
  const [toast, setToast] = useState('');
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [splashComplete, setSplashComplete] = useState(false);
  const [entryConfirmed, setEntryConfirmed] = useState(false);
  const [cloudSyncEnabled, setCloudSyncEnabled] = useState(false);
  const [cloudDataReady, setCloudDataReady] = useState(false);
  const [pendingCloudData, setPendingCloudData] = useState<Awaited<ReturnType<typeof loadCloudData>> | null>(null);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [activeAlarm, setActiveAlarm] = useState<Medicine | null>(null);
  const [firedAlarms, setFiredAlarms] = useState<Record<string, boolean>>({});
  useEffect(() => () => { bandDisconnectRef.current?.(); }, []);
  const appDataRef = useRef({ profile, medicines, appointments, stepsToday, waterToday, heartRate, bloodPressure, temperature, sleepToday, distanceToday, stepSource });
  appDataRef.current = { profile, medicines, appointments, stepsToday, waterToday, heartRate, bloodPressure, temperature, sleepToday, distanceToday, stepSource };
  const applyDailyHealth = useCallback((reading: CloudDailyHealth) => {
    setStepsToday(reading.steps); setWaterToday(reading.water);
    setHeartRate(reading.heartRate ?? 0);
    setBloodPressure(reading.systolic !== null && reading.diastolic !== null ? `${reading.systolic}/${reading.diastolic}` : '0/0');
    setTemperature(reading.temperature == null ? '0' : String(reading.temperature));
    setSleepToday(reading.sleep); setDistanceToday(reading.distance);
    setStepSource(reading.source === 'band' || reading.source === 'phone' ? reading.source : 'unavailable');
    localStorage.setItem('arogyam-water', JSON.stringify({ date: reading.date, amount: reading.water }));
  }, []);

  useEffect(() => {
    if (!supabase) { setAuthReady(true); return; }
    let active = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setCloudUser(data.session?.user ?? null);
      setAuthReady(true);
    }).catch(() => { if (active) setAuthReady(true); });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      setCloudUser(session?.user ?? null);
      if (event === 'SIGNED_OUT') { setEntryConfirmed(false); setCloudDataReady(false); setCloudSyncEnabled(false); setPendingCloudData(null); }
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!authReady) return;
    const timer = window.setTimeout(() => setSplashComplete(true), 1800);
    return () => window.clearTimeout(timer);
  }, [authReady]);

  useEffect(() => {
    const cloudUserId = cloudUser?.id;
    if (!cloudUserId || !entryConfirmed) { setCloudDataReady(false); return; }
    let active = true;
    void loadCloudData(cloudUserId, localDayKey()).then((data) => {
      if (!active) return;
      const savedOwnerId = localStorage.getItem('arogyam-cloud-owner-id');
      const localData = appDataRef.current;
      const hasUnclaimedDeviceData = Boolean(localData.profile?.name || localData.profile?.conditions.length || localData.medicines.length || localData.appointments.length || localData.stepsToday || localData.waterToday || localData.heartRate || localData.bloodPressure !== '0/0' || localData.temperature !== '0');
      if (savedOwnerId && savedOwnerId === cloudUserId) {
        setProfile(data.profile); setMedicines(data.medicines); setAppointments(data.appointments);
        if (data.dailyHealth) applyDailyHealth(data.dailyHealth);
        setCloudSyncEnabled(true); setCloudDataReady(true);
      } else if (!savedOwnerId && hasUnclaimedDeviceData) {
        setPendingCloudData(data);
        setCloudSyncEnabled(false); setCloudDataReady(false);
      } else if (savedOwnerId && savedOwnerId !== cloudUserId && hasUnclaimedDeviceData) {
        setPendingCloudData(data);
        setCloudSyncEnabled(false); setCloudDataReady(false);
      } else {
        setProfile(data.profile); setMedicines(data.medicines); setAppointments(data.appointments);
        if (data.dailyHealth) applyDailyHealth(data.dailyHealth);
        localStorage.setItem('arogyam-cloud-owner-id', cloudUserId);
        setCloudSyncEnabled(true); setCloudDataReady(true);
      }
    }).catch((error: unknown) => {
      if (active) setToast(error instanceof Error ? error.message : 'Could not load your synced data.');
    });
    return () => { active = false; };
  }, [cloudUser?.id, entryConfirmed, applyDailyHealth]);

  useEffect(() => {
    const cloudUserId = cloudUser?.id;
    if (!cloudUserId || !cloudSyncEnabled || !cloudDataReady || !profile) return;
    const timer = window.setTimeout(() => {
      const [systolic, diastolic] = bloodPressure.split('/').map(Number);
      const dailyHealth: CloudDailyHealth = {
        date: localDayKey(), heartRate: heartRate || null,
        systolic: Number.isFinite(systolic) && systolic > 0 ? systolic : null,
        diastolic: Number.isFinite(diastolic) && diastolic > 0 ? diastolic : null,
        temperature: Number(temperature) > 0 ? Number(temperature) : null,
        steps: stepsToday, water: waterToday, sleep: sleepToday, distance: distanceToday,
        source: stepSource === 'band' ? 'band' : stepSource === 'phone' ? 'phone' : 'manual',
      };
      void saveCloudData(cloudUserId, profile, medicines, appointments, dailyHealth).catch((error: unknown) => {
        setToast(error instanceof Error ? error.message : 'Could not sync your data.');
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [cloudUser?.id, cloudSyncEnabled, cloudDataReady, profile, medicines, appointments, stepsToday, waterToday, heartRate, bloodPressure, temperature, sleepToday, distanceToday, stepSource]);

  // ─── Native notification setup (runs once on mount) ─────────────────────────
  useEffect(() => {
    // Create Android notification channel + request permissions
    createMedicineNotificationChannel();

    // Listen: if user taps a notification while app is closed, open alarm UI
    let cleanup = () => {};
    listenForNotificationTap((medicineId) => {
      setMedicines((current) => {
        const med = current.find((m) => m.id === medicineId);
        if (med && !med.taken && !med.paused) {
          triggerAlarm(med);
        }
        return current;
      });
    }).then((fn) => { cleanup = fn; });
    return () => cleanup();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { localStorage.setItem('arogyam-medicines', JSON.stringify(medicines)); }, [medicines]);
  useEffect(() => { void rescheduleMedicineNotifications(medicines); }, [medicines]);
  useEffect(() => { localStorage.setItem('arogyam-appointments', JSON.stringify(appointments)); }, [appointments]);
  useEffect(() => { if (profile) localStorage.setItem('arogyam-profile', JSON.stringify(profile)); }, [profile]);
  useEffect(() => { localStorage.setItem('arogyam-large-text', largeText ? '1' : '0'); }, [largeText]);
  useEffect(() => {
    if (profile && profileNeedsDetails(profile) && sessionStorage.getItem('arogyam-profile-prompt-dismissed') !== '1') setShowProfilePrompt(true);
    else setShowProfilePrompt(false);
  }, [profile]);
  useEffect(() => { localStorage.setItem('arogyam-language', language); }, [language]);
  useEffect(() => { if (toast) { const timer = window.setTimeout(() => setToast(''), 2600); return () => window.clearTimeout(timer); } }, [toast]);

  useEffect(() => {
    if (!profile) return;
    let active = true;
    let removeListener = () => {};
    let removeWaterListener = () => {};
    listenForPhoneSteps((reading) => {
      if (!active || bandConnectedRef.current) return;
      setStepsToday(reading.steps);
      setStepSource(reading.available ? 'phone' : 'unavailable');
    }).then((handle) => { removeListener = () => { void handle.remove(); }; });
    listenForPhoneWater((reading) => {
      if (!active || typeof reading.water !== 'number') return;
      setWaterToday(reading.water);
      localStorage.setItem('arogyam-water', JSON.stringify({ date: localDayKey(), amount: reading.water }));
    }).then((handle) => { removeWaterListener = () => { void handle.remove(); }; });
    startPhoneStepTracking().then((reading) => {
      if (!active) return;
      if (!bandConnectedRef.current) {
        setStepsToday(reading.steps);
        setStepSource(reading.available ? 'phone' : 'unavailable');
      }
      if (typeof reading.water === 'number') setWaterToday(reading.water);
      setPhoneReady(true);
    }).catch(() => { if (active) { setStepSource('unavailable'); setPhoneReady(true); } });
    return () => { active = false; removeListener(); removeWaterListener(); };
  }, [profile]);

  useEffect(() => {
    if (!profile || !phoneReady) return;
    void updatePhoneWidget({ steps: stepsToday, water: waterToday, stepGoal: profile.steps, waterGoal: profile.water });
  }, [profile, stepsToday, waterToday, phoneReady]);

  // Reset today's medicine marks at local midnight, including if the app stayed open.
  useEffect(() => {
    const checkDay = () => {
      const today = localDayKey();
      const lastDate = localStorage.getItem('arogyam-medicines-date');
      if (lastDate !== today) {
        setMedicines((current) => current.map((medicine) => ({ ...medicine, taken: false })));
        setFiredAlarms({});
        localStorage.setItem('arogyam-medicines-date', today);
      }
    };
    checkDay();
    const timer = window.setInterval(checkDay, 30_000);
    document.addEventListener('visibilitychange', checkDay);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', checkDay); };
  }, []);

  const triggerAlarm = useCallback((med: Medicine) => {
    setActiveAlarm(med);
    startAlarmSound();
    triggerVibration();
    triggerSystemNotification(
      `${med.name} - ${ui(language, 'Medicine Reminder')}`,
      `${med.dosage} · ${ui(language, med.food)}`
    );
  }, [language]);

  const stopCurrentAlarm = () => {
    stopAlarmSound();
    setActiveAlarm(null);
  };

  const handleTakeAlarmMedicine = (id: number) => {
    stopCurrentAlarm();
    markTaken(id);
    setToast(ui(language, 'Marked as taken'));
  };

  const handleSnoozeAlarm = (med: Medicine, minutes = 5) => {
    stopCurrentAlarm();
    setToast(ui(language, 'Alarm snoozed for 5 minutes'));
    window.setTimeout(() => {
      triggerAlarm(med);
    }, minutes * 60 * 1000);
  };

  const handleTestAlarm = async () => {
    const now = new Date();
    const currentH = String(now.getHours()).padStart(2, '0');
    const currentM = String(now.getMinutes()).padStart(2, '0');
    const sampleMed: Medicine = medicines.find((m) => !m.paused && !m.taken) || medicines[0] || {
      id: 999999,
      name: 'Metformin',
      dosage: '1 tablet',
      time: `${currentH}:${currentM}`,
      food: 'After food',
      scheduleDays: [0, 1, 2, 3, 4, 5, 6],
      paused: false,
      taken: false,
    };
    triggerAlarm(sampleMed);
    if (Capacitor.isNativePlatform()) {
      const allowed = await requestNativeNotificationPermission();
      if (!allowed) {
        setToast(ui(language, 'Alarm is ringing in the app. Enable Arogyam notifications in system settings for scheduled reminders.'));
        return;
      }
      await createMedicineNotificationChannel();
      const existingReminderResults: boolean[] = [];
      for (const medicine of medicines.filter((savedMedicine) => !savedMedicine.paused)) {
        const [hour = '0', minute = '0'] = medicine.time.split(':');
        existingReminderResults.push(await scheduleMedicineNotification(medicine.id, medicine.name, medicine.dosage, ui(language, medicine.food), Number(hour), Number(minute), medicine.scheduleDays));
      }
      const testScheduled = await scheduleTestNotification();
      const allScheduled = testScheduled && existingReminderResults.every(Boolean);
      setToast(ui(language, allScheduled ? 'Test alarm started' : 'Allow Arogyam notifications and Alarms & reminders in Android settings, then test again.'));
      return;
    }
    await requestNotificationPermission();
    setToast(ui(language, 'Test alarm started'));
  };

  // Medicine alarm checker: checks every second against scheduled times
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = new Date();
      const currentH = String(now.getHours()).padStart(2, '0');
      const currentM = String(now.getMinutes()).padStart(2, '0');
      const currentTime = `${currentH}:${currentM}`;
      const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

      medicines.forEach((med) => {
        if (med.paused || med.taken) return;
        const todayIndex = (now.getDay() + 6) % 7;
        if (!med.scheduleDays.includes(todayIndex)) return;
        const [medH = '', medM = ''] = med.time.split(':');
        const medTimeNorm = `${medH.padStart(2, '0')}:${medM.padStart(2, '0')}`;

        if (medTimeNorm === currentTime) {
          const fireKey = `${med.id}-${todayKey}-${currentTime}`;
          if (!firedAlarms[fireKey]) {
            setFiredAlarms((prev) => ({ ...prev, [fireKey]: true }));
            triggerAlarm(med);
          }
        }
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [medicines, firedAlarms, triggerAlarm]);

  const copy = (key: Parameters<typeof t>[1]) => t(language, key);
  const markTaken = (id: number) => setMedicines((current) => current.map((medicine) => medicine.id === id ? { ...medicine, taken: true } : medicine));
  const toggleMedicinePause = async (medicine: Medicine) => {
    const paused = !medicine.paused;
    setMedicines((current) => current.map((item) => item.id === medicine.id ? { ...item, paused } : item));
    if (paused) {
      await cancelMedicineNotification(medicine.id);
      setToast(ui(language, 'Medicine paused'));
      return;
    }
    let scheduled = true;
    if (Capacitor.isNativePlatform()) {
      const [hour = '0', minute = '0'] = medicine.time.split(':');
      scheduled = await scheduleMedicineNotification(medicine.id, medicine.name, medicine.dosage, ui(language, medicine.food), Number(hour), Number(minute), medicine.scheduleDays);
    }
    setToast(ui(language, scheduled ? 'Medicine resumed' : 'Medicine resumed, but reminders need notification and alarm access in Android settings.'));
  };
  const deleteMedicine = (id: number) => {
    cancelMedicineNotification(id);
    setMedicines((current) => current.filter((medicine) => medicine.id !== id));
    if (cloudUser && cloudSyncEnabled) void deleteCloudRecord('medicines', cloudUser.id, id).catch((error: unknown) => setToast(error instanceof Error ? error.message : 'Could not sync this deletion.'));
  };
  const changeLanguage = () => setLanguage(language === 'en' ? 'hi' : 'en');
  const disconnectHardware = () => { bandDisconnectRef.current?.(); bandDisconnectRef.current = null; bandConnectedRef.current = false; setBandConnected(false); setStepSource(phoneReady ? 'phone' : 'checking'); setToast(ui(language, 'Health band disconnected')); };
  const connectHardware = async () => { const disconnect = await connectBand((reading) => { if (reading.hr !== undefined) setHeartRate(reading.hr); if (reading.sys !== undefined && reading.dia !== undefined) setBloodPressure(`${reading.sys}/${reading.dia}`); if (reading.temp !== undefined) setTemperature(String(reading.temp)); if (reading.sleep !== undefined) setSleepToday(reading.sleep); if (reading.dist !== undefined) setDistanceToday(reading.dist); if (reading.steps !== undefined) setStepsToday(reading.steps); if (reading.water !== undefined) { setWaterToday(reading.water); localStorage.setItem('arogyam-water', JSON.stringify({ date: localDayKey(), amount: reading.water })); } setStepSource('band'); }, () => { bandDisconnectRef.current = null; bandConnectedRef.current = false; setBandConnected(false); setStepSource(phoneReady ? 'phone' : 'checking'); setToast(ui(language, 'Health band disconnected')); }); if (disconnect) { bandDisconnectRef.current = disconnect; bandConnectedRef.current = true; setBandConnected(true); setStepSource('band'); setBandSetup(false); setToast(ui(language, 'Band connected')); } else { setToast(ui(language, 'Please use Chrome on Android')); } };
  const addWater = () => setWaterToday((value) => { const next = value + 250; localStorage.setItem('arogyam-water', JSON.stringify({ date: localDayKey(), amount: next })); return next; });
  const saveProfile = (updatedProfile: Profile) => { const normalized = { ...updatedProfile, steps: Number(updatedProfile.steps) || 10000 }; localStorage.setItem('arogyam-profile', JSON.stringify(normalized)); setProfile(normalized); setShowProfileEdit(false); setToast(ui(language, 'Your information was saved')); };
  const saveAppointment = (appointment: Appointment) => { setAppointments((current) => [...current.filter((item) => item.id !== appointment.id), appointment].sort((a, b) => new Date(`${a.date}T${a.time}`).getTime() - new Date(`${b.date}T${b.time}`).getTime())); if (appointment.reminderMinutes) void scheduleAppointmentNotifications(appointment.id, appointment.date, appointment.time, appointment.reminderMinutes).then((scheduled) => { if (!scheduled) setToast(ui(language, 'Appointment saved. Enable notifications to receive reminders.')); }); setShowAppointments(false); setToast(ui(language, 'Appointment saved')); };
  const deleteAppointment = (id: number) => {
    void cancelAppointmentNotifications(id);
    setAppointments((current) => current.filter((appointment) => appointment.id !== id));
    if (cloudUser && cloudSyncEnabled) void deleteCloudRecord('appointments', cloudUser.id, id).catch((error: unknown) => setToast(error instanceof Error ? error.message : 'Could not sync this deletion.'));
  };
  const importDeviceData = async () => {
    if (!cloudUser || !pendingCloudData) return;
    const local = appDataRef.current;
    const mergedProfile = local.profile && pendingCloudData.profile ? mergeProfileData(local.profile, pendingCloudData.profile) : local.profile ?? pendingCloudData.profile;
    if (!mergedProfile) throw new Error('Finish your health profile before saving it to this account.');
    const mergedMedicines = mergeLocalRecords(local.medicines, pendingCloudData.medicines);
    const mergedAppointments = mergeLocalRecords(local.appointments, pendingCloudData.appointments);
    const remoteHealth = pendingCloudData.dailyHealth;
    const [systolic, diastolic] = local.bloodPressure.split('/').map(Number);
    const mergedHealth: CloudDailyHealth = {
      date: localDayKey(),
      heartRate: local.heartRate || remoteHealth?.heartRate || null,
      systolic: systolic > 0 ? systolic : remoteHealth?.systolic ?? null,
      diastolic: diastolic > 0 ? diastolic : remoteHealth?.diastolic ?? null,
      temperature: Number(local.temperature) > 0 ? Number(local.temperature) : remoteHealth?.temperature ?? null,
      steps: Math.max(local.stepsToday, remoteHealth?.steps ?? 0),
      water: Math.max(local.waterToday, remoteHealth?.water ?? 0),
      sleep: local.sleepToday ?? remoteHealth?.sleep ?? null, distance: local.distanceToday ?? remoteHealth?.distance ?? null,
      source: local.stepSource === 'band' ? 'band' : local.stepSource === 'phone' ? 'phone' : remoteHealth?.source ?? 'manual',
    };
    await saveCloudData(cloudUser.id, mergedProfile, mergedMedicines, mergedAppointments, mergedHealth);
    localStorage.setItem('arogyam-cloud-owner-id', cloudUser.id);
    setProfile(mergedProfile); setMedicines(mergedMedicines); setAppointments(mergedAppointments);
    setPendingCloudData(null); setCloudSyncEnabled(true); setCloudDataReady(true);
  };
  const useAccountData = () => {
    if (!cloudUser || !pendingCloudData) return;
    if (pendingCloudData.profile) localStorage.setItem('arogyam-profile', JSON.stringify(pendingCloudData.profile));
    else localStorage.removeItem('arogyam-profile');
    localStorage.setItem('arogyam-medicines', JSON.stringify(pendingCloudData.medicines));
    localStorage.setItem('arogyam-appointments', JSON.stringify(pendingCloudData.appointments));
    if (pendingCloudData.dailyHealth) applyDailyHealth(pendingCloudData.dailyHealth);
    else { setStepsToday(0); setWaterToday(0); setHeartRate(0); setBloodPressure('0/0'); setTemperature('0'); setSleepToday(null); setDistanceToday(null); }
    localStorage.setItem('arogyam-water', JSON.stringify({ date: localDayKey(), amount: pendingCloudData.dailyHealth?.water ?? 0 }));
    localStorage.setItem('arogyam-cloud-owner-id', cloudUser.id);
    setProfile(pendingCloudData.profile); setMedicines(pendingCloudData.medicines); setAppointments(pendingCloudData.appointments);
    setPendingCloudData(null); setCloudSyncEnabled(true); setCloudDataReady(true);
  };
  const resetProfile = () => { cancelAllMedicineNotifications(); localStorage.removeItem('arogyam-profile'); setProfile(null); setShowProfileEdit(false); };

  const handleSaveMedicine = async (medicine: Omit<Medicine, 'id' | 'taken' | 'paused'>) => {
    const id = Date.now();
    const [h = '0', m = '0'] = medicine.time.split(':');
    let remindersAllowed = true;
    if (Capacitor.isNativePlatform()) {
      remindersAllowed = await requestNativeNotificationPermission();
      if (remindersAllowed) {
        await createMedicineNotificationChannel();
        remindersAllowed = await scheduleMedicineNotification(id, medicine.name, medicine.dosage, ui(language, medicine.food), Number(h), Number(m), medicine.scheduleDays);
      }
    } else {
      await requestNotificationPermission();
    }
    setMedicines((current) => [...current, { ...medicine, id, taken: false, paused: false }]);
    setShowAdd(false);
    setToast(ui(language, remindersAllowed ? 'Medicine added' : 'Medicine added, but reminders need notification and alarm access in Android settings.'));
  };

  if (!authReady || !splashComplete) return <SplashScreen />;
  if (!cloudUser) return <PhoneAuthScreen user={null} onContinue={() => setEntryConfirmed(true)} onUseAnotherAccount={() => {}} />;
  if (!entryConfirmed) return <PhoneAuthScreen user={cloudUser} onContinue={() => setEntryConfirmed(true)} onUseAnotherAccount={() => { void supabase?.auth.signOut(); }} />;
  if (pendingCloudData) return <main className="auth-page"><section className="auth-card auth-data-choice">
    <img className="auth-logo" src="/IMG_1169.jpg" alt="Arogyam" />
    <span className="auth-kicker"><Cloud size={15} /> ACCOUNT DATA</span>
    <h1>Choose your health data</h1>
    <p className="auth-subtitle">This device has saved health information. Choose whether to merge it with {cloudUser.phone || 'your account'} or use the data already in this account. The existing account data stays in Supabase.</p>
    <button className="primary-button full auth-submit" onClick={() => void importDeviceData().catch((error: unknown) => setToast(error instanceof Error ? error.message : 'Could not save your data.'))}>Merge this device into my account <ArrowRight size={19} /></button>
    <button className="outline-button full" onClick={useAccountData}>Use account data on this device</button>
  </section></main>;
  if (!cloudDataReady) return <SplashScreen />;
  if (!profile) return <Setup language={language} onComplete={setProfile} />;

  const currentPage = tab === 'home' ? <Home language={language} profile={profile} medicines={medicines} appointments={appointments} copy={copy} onTaken={markTaken} onEmergency={() => setShowEmergency(true)} onManageAppointments={() => setShowAppointments(true)} waterToday={waterToday} onAddWater={addWater} stepsToday={stepsToday} stepSource={stepSource} heartRate={heartRate} bloodPressure={bloodPressure} temperature={temperature} onNavigate={setTab} /> : tab === 'medicines' ? <Medicines language={language} medicines={medicines} copy={copy} onTaken={markTaken} onTogglePause={toggleMedicinePause} onDelete={deleteMedicine} onAdd={() => setShowAdd(true)} onTestAlarm={handleTestAlarm} /> : tab === 'health' ? (bandSetup ? <BandSetup language={language} connected={bandConnected} onBack={() => setBandSetup(false)} onConnect={connectHardware} onDisconnect={disconnectHardware} /> : <Health language={language} connected={bandConnected} onOpenSetup={() => setBandSetup(true)} onToast={setToast} heartRate={heartRate} bloodPressure={bloodPressure} temperature={temperature} stepsToday={stepsToday} stepSource={stepSource} waterToday={waterToday} onAddWater={addWater} profile={profile} sleepToday={sleepToday} distanceToday={distanceToday} />) : tab === 'care' ? <CarePortal user={cloudUser} onToast={setToast} /> : tab === 'ai' ? <AIHelp language={language} copy={copy} profile={profile} health={{ heartRate, bloodPressure, temperature, stepsToday, waterToday }} /> : <More language={language} profile={profile} largeText={largeText} setLargeText={setLargeText} onLanguage={changeLanguage} onEmergency={() => setShowEmergency(true)} onEditProfile={() => setShowProfileEdit(true)} onResetProfile={resetProfile} accountLabel={cloudUser?.phone ?? null} syncEnabled={cloudSyncEnabled} onManageAccount={() => setShowAccountModal(true)} onSignOut={() => { void supabase?.auth.signOut(); }} />;
  return <div className={`app-frame ${largeText ? 'large-text' : ''}`}><div className="desktop-header"><Leaf size={22} /> AROGYAM <span>{ui(language, 'Your everyday health companion')}</span></div><div className="phone-shell"><header className="app-header"><div className="brand"><img src="/IMG_1169.jpg" alt="Arogyam logo" /><div><strong>Arogyam</strong></div></div><div className="header-actions"><button className="language-toggle" onClick={changeLanguage}><Languages size={18} /> {language === 'en' ? 'हिं' : 'EN'}</button><button className="language-toggle" aria-label={ui(language, 'Appointments')} title={ui(language, 'Appointments')} onClick={() => setShowAppointments(true)}><CalendarPlus size={18} /></button></div></header><main className="page-content">{currentPage}</main><nav className="bottom-nav">{([['home', Sun], ['medicines', AlarmClock], ['health', HeartPulse], ['care', Stethoscope], ['ai', Sparkles], ['more', MoreHorizontal]] as const).map(([key, Icon]) => <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}><Icon size={24} /><span>{key === 'care' ? 'Care' : copy(key === 'ai' ? 'aiHelp' : key)}</span></button>)}</nav></div>{showAdd && <AddMedicine language={language} onClose={() => setShowAdd(false)} onSave={handleSaveMedicine} />}{showProfileEdit && <ProfileEditor language={language} profile={profile} onClose={() => setShowProfileEdit(false)} onSave={saveProfile} onReset={resetProfile} />}{showAppointments && <AppointmentManager language={language} appointments={appointments} onClose={() => setShowAppointments(false)} onSave={saveAppointment} onDelete={deleteAppointment} />}{showProfilePrompt && <ProfileCompletionPrompt language={language} onComplete={() => { setShowProfilePrompt(false); setShowProfileEdit(true); }} onLater={() => { sessionStorage.setItem('arogyam-profile-prompt-dismissed', '1'); setShowProfilePrompt(false); }} />}{showEmergency && <Emergency language={language} profile={profile} onClose={() => setShowEmergency(false)} />}{showAccountModal && cloudUser && <CloudAccountModal user={cloudUser} onClose={() => setShowAccountModal(false)} onSignOut={() => { setShowAccountModal(false); setEntryConfirmed(false); }} />}{activeAlarm && <div className="alarm-overlay"><div className="alarm-card"><div className="alarm-icon-ring"><Bell size={42} className="alarm-bell-icon" /></div><span className="alarm-badge"><AlarmClock size={16} /> {formatTime(activeAlarm.time)} · {ui(language, 'Medicine Reminder')}</span><h1 className="alarm-title">{ui(language, 'Time to take your medicine!')}</h1><div className="alarm-medicine-details"><strong className="alarm-med-name">{activeAlarm.name}</strong><div className="alarm-med-meta"><span className="alarm-chip dosage">{activeAlarm.dosage}</span><span className="alarm-chip food">{ui(language, activeAlarm.food)}</span></div></div><p className="alarm-help-text">{ui(language, 'Please take this medication as prescribed by your doctor.')}</p><div className="alarm-actions"><button className="primary-button full alarm-take-btn" onClick={() => handleTakeAlarmMedicine(activeAlarm.id)}><Check size={22} /> {ui(language, 'Mark taken')}</button><div className="alarm-secondary-actions"><button className="alarm-snooze-btn" onClick={() => handleSnoozeAlarm(activeAlarm, 5)}><AlarmClock size={18} /> {ui(language, 'Snooze 5 min')}</button><button className="alarm-dismiss-btn" onClick={stopCurrentAlarm}><X size={18} /> {ui(language, 'Dismiss')}</button></div></div></div></div>}{toast && <div className="toast"><Check size={18} /> {toast}</div>}</div>;
}

function Home({ language, profile, medicines, appointments, copy, onTaken, onEmergency, onManageAppointments, waterToday, onAddWater, stepsToday, stepSource, heartRate, bloodPressure, temperature, onNavigate }: LangProps & { profile: Profile; medicines: Medicine[]; appointments: Appointment[]; copy: (key: Parameters<typeof t>[1]) => string; onTaken: (id: number) => void; onEmergency: () => void; onManageAppointments: () => void; waterToday: number; onAddWater: () => void; stepsToday: number; stepSource: 'checking' | 'phone' | 'band' | 'unavailable'; heartRate: number; bloodPressure: string; temperature: string; onNavigate: (tab: Tab) => void }) {
  const todayIndex = (new Date().getDay() + 6) % 7;
  const todaysMedicines = medicines.filter((medicine) => !medicine.paused && medicine.scheduleDays.includes(todayIndex));
  const nextMedicine = todaysMedicines.find((medicine) => !medicine.taken);
  const upcomingAppointment = appointments.filter((appointment) => new Date(`${appointment.date}T${appointment.time}`) >= new Date()).sort((a, b) => new Date(`${a.date}T${a.time}`).getTime() - new Date(`${b.date}T${b.time}`).getTime())[0];
  const medicineProgress = todaysMedicines.length === 0 ? 0 : (todaysMedicines.filter((medicine) => medicine.taken).length / todaysMedicines.length) * 100;
  const today = new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
  const stepLabel = stepSource === 'phone' ? ui(language, 'Phone step sensor') : stepSource === 'band' ? ui(language, 'Health band') : stepSource === 'checking' ? ui(language, 'Checking step sensor') : ui(language, isNativeAndroid() ? 'Step sensor unavailable' : isNativeIOS() ? 'Allow motion access to count steps' : 'Install the Arogyam app for phone steps');
  return <div className="home-page"><section className="hero-banner"><div><span className="eyebrow light"><Sun size={16} /> {today}</span><h1>{copy('goodMorning')}<br /><span>{profile.name}</span></h1><p>{ui(language, 'Small steps today make a healthier tomorrow.')}</p></div><div className="leaf-orbit"><img src="/IMG_1169.jpg" alt="Arogyam symbol" /></div></section><button className="emergency-button" onClick={onEmergency}><ShieldAlert size={25} /> {copy('emergency')}<span>{ui(language, 'Tap if you need immediate help')}</span></button><section className="section-block"><div className="section-heading"><h2>{copy('nextMedicine')}</h2><button className="link-button" onClick={() => onNavigate('medicines')}>{ui(language, 'See all')} <ChevronRight size={18} /></button></div>{nextMedicine ? <div className="medicine-highlight"><div className="medicine-icon"><AlarmClock size={26} /></div><div className="medicine-info"><strong>{nextMedicine.name}</strong><span>{nextMedicine.dosage} · {ui(language, nextMedicine.food)}</span><b>{formatTime(nextMedicine.time)}</b></div><button className="take-button" onClick={() => onTaken(nextMedicine.id)}>{nextMedicine.taken ? <Check size={22} /> : copy('taken')}</button></div> : <Empty icon={AlarmClock} text={copy('noMedicines')} />}</section><section className="section-block"><div className="section-heading"><h2>{copy('goals')}</h2><span className="soft-label">{ui(language, 'Today so far')}</span></div><div className="rings-row"><ProgressRing value={medicineProgress} color="#2E8B57" icon={Check} label={copy('medicineGoal')} /><ProgressRing value={profile.water ? (waterToday / profile.water) * 100 : 0} color="#399CC1" icon={Droplets} label={copy('water')} /><ProgressRing value={profile.steps ? (stepsToday / profile.steps) * 100 : 0} color="#C5CB3E" icon={Target} label={copy('steps')} /></div><p className="source-note">{stepLabel} · {stepsToday.toLocaleString()} {ui(language, 'steps')}</p></section><section className="vitals-strip"><div className="section-heading"><h2>{copy('liveVitals')}</h2><span className="live-dot"><i /> {ui(language, stepSource === 'band' ? 'Band connected' : 'No vital sensor connected')}</span></div><div className="vitals-grid"><Vital language={language} label="Heart rate" value={heartRate ? `${heartRate}` : '—'} unit="BPM" status={heartRate ? 'recorded' : 'unavailable'} /><Vital language={language} label="Blood pressure" value={bloodPressure === '0/0' ? '—' : bloodPressure} unit="mmHg" status={bloodPressure === '0/0' ? 'unavailable' : 'recorded'} /><Vital language={language} label="Temperature" value={temperature === '0' ? '—' : temperature} unit="°C" status={temperature === '0' ? 'unavailable' : 'recorded'} /></div></section><section className="food-card"><div className="card-icon lime"><Utensils size={22} /></div><div><span className="eyebrow">{copy('foodPlan')}</span><h2>{ui(language, 'Your plan will appear here')}</h2><p>{ui(language, 'Add your details or ask Arogyam AI for a simple meal suggestion.')}</p></div><ChevronRight /></section><button className="appointment-card appointment-card-button" onClick={onManageAppointments}><div className="calendar-box"><CalendarDays size={25} /></div><div><span className="eyebrow">{copy('appointment')}</span><h2>{upcomingAppointment ? upcomingAppointment.title : ui(language, 'No appointment added')}</h2><p>{upcomingAppointment ? `${new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium' }).format(new Date(`${upcomingAppointment.date}T${upcomingAppointment.time}`))} · ${formatTime(upcomingAppointment.time)}${upcomingAppointment.doctor ? ` · ${upcomingAppointment.doctor}` : ''}` : ui(language, 'Tap to schedule or manage appointments')}</p></div><ChevronRight /></button><button className="water-button" onClick={onAddWater}><Droplets size={22} /> {ui(language, 'Add a glass of water')} <span>+250 ml</span></button></div>;
}

function Vital({ language, label, value, unit, status }: LangProps & { label: string; value: string; unit: string; status: 'recorded' | 'unavailable' }) { return <div className="vital"><span>{ui(language, label)}</span><strong className={status}>{value}</strong><small>{status === 'unavailable' ? ui(language, 'Needs a sensor') : `${unit} · ${ui(language, 'Recorded')}`}</small></div>; }
function Empty({ icon: Icon, text }: { icon: typeof AlarmClock; text: string }) { return <div className="empty-state"><Icon size={26} /><span>{text}</span></div>; }

function Medicines({ language, medicines, copy, onTaken, onTogglePause, onDelete, onAdd, onTestAlarm }: LangProps & { medicines: Medicine[]; copy: (key: Parameters<typeof t>[1]) => string; onTaken: (id: number) => void; onTogglePause: (medicine: Medicine) => void; onDelete: (id: number) => void; onAdd: () => void; onTestAlarm: () => void }) {
  const todayIndex = (new Date().getDay() + 6) % 7;
  const todaysDoses = medicines.filter((medicine) => !medicine.paused && medicine.scheduleDays.includes(todayIndex));
  const takenToday = todaysDoses.filter((medicine) => medicine.taken).length;
  const progress = todaysDoses.length ? Math.round((takenToday / todaysDoses.length) * 100) : 0;
  return <div className="sub-page">
    <div className="page-title-row"><div><span className="eyebrow"><Leaf size={16} /> {ui(language, 'Daily care')}</span><h1>{copy('medicines')}</h1></div></div>
    <button className="primary-button full" onClick={onAdd}><Plus size={22} /> {copy('addMedicine')}</button>
    <div className="adherence-card"><div><span>{ui(language, 'Today’s doses')}</span><strong>{todaysDoses.length ? `${progress}%` : '—'}</strong></div><div className="adherence-bars"><i className="today" style={{ height: `${progress}%` }} /></div><small>{todaysDoses.length ? `${takenToday} ${ui(language, 'of')} ${todaysDoses.length} ${ui(language, 'logged as taken')}` : ui(language, 'No doses scheduled today')}</small></div>
    <div className="section-heading"><h2>{ui(language, 'My medicines')}</h2><span className="soft-label">{medicines.filter((medicine) => !medicine.paused).length} {ui(language, 'active')}</span></div>
    {medicines.length === 0 ? <Empty icon={Leaf} text={copy('noMedicines')} /> : <div className="medicine-list">{medicines.map((medicine) => <div className={`medicine-card ${medicine.paused ? 'paused' : ''}`} key={medicine.id}><div className="medicine-card-top"><div className="medicine-icon"><AlarmClock size={23} /></div><div><h2>{medicine.name}</h2><p>{medicine.dosage} · {ui(language, medicine.food)} · {formatScheduleDays(language, medicine.scheduleDays)}</p></div><strong className="time-label">{formatTime(medicine.time)}</strong></div><div className="medicine-actions"><button disabled={medicine.taken || medicine.paused} onClick={() => onTaken(medicine.id)}><Check size={18} /> {medicine.taken ? ui(language, 'Taken today') : ui(language, 'Mark taken')}</button><button onClick={() => onTogglePause(medicine)}><Pause size={17} /> {medicine.paused ? ui(language, 'Resume') : ui(language, 'Pause')}</button><button className="danger-action" onClick={() => onDelete(medicine.id)}><Trash2 size={17} /> {ui(language, 'Delete')}</button></div></div>)}</div>}
    <div className="sound-notice"><Bell size={22} /><div><strong>{ui(language, 'Medicine alarm is ready')}</strong><p>{ui(language, 'Tap “Test alarm” once to check notifications and sound.')}</p></div><button className="outline-button" onClick={onTestAlarm}>{ui(language, 'Test alarm')}</button></div>
    <section className="info-card"><Zap size={21} /><div><strong>{ui(language, 'How reminders work')}</strong><p>{ui(language, 'Reminders follow the time and weekdays saved for each medicine. Check notification access if an alarm does not appear.')}</p></div></section>
  </div>;
}

function AddMedicine({ language, onClose, onSave }: LangProps & { onClose: () => void; onSave: (medicine: Omit<Medicine, 'id' | 'taken' | 'paused'>) => void }) {
  const [name, setName] = useState(''); const [dosage, setDosage] = useState('1 tablet'); const [time, setTime] = useState('08:00'); const [food, setFood] = useState('After food'); const [days, setDays] = useState([true, true, true, true, true, false, false]);
  const toggleDay = (index: number) => setDays((current) => current.map((selected, dayIndex) => dayIndex === index ? !selected : selected));
  return <div className="modal-backdrop"><div className="modal-sheet"><div className="modal-header"><div><span className="eyebrow">{ui(language, 'Daily care')}</span><h2>{ui(language, 'Add a medicine')}</h2></div><IconButton label={ui(language, 'Close')} onClick={onClose}><X /></IconButton></div><label>{ui(language, 'Medicine name')}<input value={name} onChange={(event) => setName(event.target.value)} placeholder={ui(language, 'For example Metformin')} /></label><label>{ui(language, 'Dosage')}<input value={dosage} onChange={(event) => setDosage(event.target.value)} /></label><div className="two-columns"><label>{ui(language, 'Time')}<input type="time" value={time} onChange={(event) => setTime(event.target.value)} /></label><label>{ui(language, 'Food')}<select value={food} onChange={(event) => setFood(event.target.value)}><option>{ui(language, 'After food')}</option><option>{ui(language, 'Before food')}</option><option>{ui(language, 'Any time')}</option></select></label></div><p className="helper">{ui(language, 'Choose the days your clinician prescribed.')}</p><div className="weekday-row">{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => <button type="button" key={`${day}-${index}`} className={days[index] ? 'selected' : ''} onClick={() => toggleDay(index)}>{day}</button>)}</div><button className="primary-button full" disabled={!name.trim() || !days.some(Boolean)} onClick={() => onSave({ name, dosage, time, food, scheduleDays: days.map((selected, index) => selected ? index : -1).filter((day) => day >= 0) })}><Check size={21} /> {ui(language, 'Save medicine')}</button></div></div>;
}

function Health({ language, connected, onOpenSetup, onToast, heartRate, bloodPressure, temperature, stepsToday, stepSource, waterToday, onAddWater, profile, sleepToday, distanceToday }: LangProps & { connected: boolean; onOpenSetup: () => void; onToast: (text: string) => void; heartRate: number; bloodPressure: string; temperature: string; stepsToday: number; stepSource: 'checking' | 'phone' | 'band' | 'unavailable'; waterToday: number; onAddWater: () => void; profile: Profile; sleepToday: number | null; distanceToday: number | null }) {
  type CheckIn = { id: string; at: string; mood: string; note: string; severity: number };
  const [checkIns, setCheckIns] = useState<CheckIn[]>(() => {
    try { return JSON.parse(localStorage.getItem('arogyam-check-ins') || '[]') as CheckIn[]; }
    catch { return []; }
  });
  const [mood, setMood] = useState('Okay');
  const [note, setNote] = useState('');
  const [severity, setSeverity] = useState(3);
  useEffect(() => { localStorage.setItem('arogyam-check-ins', JSON.stringify(checkIns)); }, [checkIns]);
  const saveCheckIn = () => {
    if (!note.trim()) return;
    setCheckIns((current) => [{ id: String(Date.now()), at: new Date().toISOString(), mood, note: note.trim(), severity }, ...current].slice(0, 60));
    setNote('');
  };
  const stepProgress = profile.steps ? (stepsToday / profile.steps) * 100 : 0;
  const stepDetail = stepSource === 'phone' ? 'Steps measured by this phone. Keep it with you while walking.' : stepSource === 'band' ? 'Steps received from your connected health band.' : stepSource === 'checking' ? 'Checking whether this phone has a step sensor.' : isNativeAndroid() ? 'This phone does not expose a step counter sensor.' : isNativeIOS() ? 'Allow motion access so Arogyam can read your daily step count.' : 'Phone step tracking is available in the installed mobile app.';
  return <div className="sub-page"><div className="page-title-row"><div><span className="eyebrow"><Activity size={16} /> {ui(language, 'Your body, simply')}</span><h1>{ui(language, 'Health')}</h1></div><div className="connection-dot"><i /> {connected ? ui(language, 'Connected') : ui(language, 'Not connected')}</div></div><button className="band-card band-card-button" onClick={onOpenSetup}><div className="watch-art"><Watch size={38} /></div><div><h2>{connected ? ui(language, 'Arogyam Band connected') : ui(language, 'Set up my health band')}</h2><p>{connected ? ui(language, 'Manage your hardware connection.') : ui(language, 'Connect your real band to receive readings.')}</p></div><ChevronRight className="success-icon" /></button><div className="health-vitals"><Vital language={language} label="Heart rate" value={heartRate ? `${heartRate}` : '—'} unit="BPM" status={heartRate ? 'recorded' : 'unavailable'} /><Vital language={language} label="Blood pressure" value={bloodPressure === '0/0' ? '—' : bloodPressure} unit="mmHg" status={bloodPressure === '0/0' ? 'unavailable' : 'recorded'} /><Vital language={language} label="Temperature" value={temperature === '0' ? '—' : temperature} unit="°C" status={temperature === '0' ? 'unavailable' : 'recorded'} /><Vital language={language} label="Sleep" value={sleepToday == null ? '—' : String(sleepToday)} unit="hours" status={sleepToday == null ? 'unavailable' : 'recorded'} /></div><section className="steps-card"><div className="steps-ring" style={{ background: `conic-gradient(var(--lime) ${Math.min(stepProgress, 100)}%, #e8f0ea 0deg)` }}><div><strong>{stepsToday.toLocaleString()}</strong><span>{ui(language, 'of')} {profile.steps.toLocaleString()}</span></div></div><div><span className="eyebrow">{ui(language, "Today's movement")}</span><h2>{stepsToday ? ui(language, 'You are on your way') : ui(language, 'No steps recorded yet')}</h2><p>{stepsToday ? `${Math.round(stepProgress)}% ${ui(language, '% of your daily steps goal.')}` : ui(language, stepDetail)}</p><p className="source-note">{ui(language, 'Weekly step history is not available yet.')}</p></div></section><div className="health-grid"><div className="metric-card"><Droplets size={22} /><strong>{waterToday} ml</strong><span>{ui(language, 'Water today')}</span><button onClick={onAddWater}>{ui(language, '+ glass')}</button></div><div className="metric-card"><MapPin size={22} /><strong>{distanceToday == null ? '—' : `${distanceToday.toFixed(1)} km`}</strong><span>{ui(language, 'Distance today')}</span><small>{ui(language, distanceToday == null ? 'Needs a connected device' : 'From connected health band')}</small></div><div className="metric-card"><Activity size={22} /><strong>{ui(language, 'Unavailable')}</strong><span>{ui(language, 'Body temperature & BP')}</span><small>{ui(language, 'Requires external sensor')}</small></div></div><section className="check-in-card"><div className="section-heading"><div><span className="eyebrow">{ui(language, 'Private to this device')}</span><h2>{ui(language, 'Daily check-in')}</h2></div><HeartPulse size={22} /></div><p className="check-in-intro">{ui(language, 'Track how you feel and any symptoms to discuss with your care team. This is not a diagnosis.')}</p><label className="check-in-label">{ui(language, 'How are you feeling today?')}<select value={mood} onChange={(event) => setMood(event.target.value)}><option value="Great">{ui(language, 'Great')}</option><option value="Okay">{ui(language, 'Okay')}</option><option value="Low">{ui(language, 'Low')}</option><option value="Unwell">{ui(language, 'Unwell')}</option></select></label><label className="check-in-label">{ui(language, 'Symptoms or notes')}<textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={500} placeholder={ui(language, 'Optional note for yourself')} /></label><label className="severity-label"><span>{ui(language, 'Symptom intensity')} <strong>{severity}/10</strong></span><input aria-label={ui(language, 'Symptom intensity')} type="range" min="1" max="10" value={severity} onChange={(event) => setSeverity(Number(event.target.value))} /></label><button className="primary-button full" onClick={saveCheckIn} disabled={!note.trim()}><Plus size={19} /> {ui(language, 'Save check-in')}</button>{checkIns.length > 0 && <div className="check-in-history"><h3>{ui(language, 'Recent check-ins')}</h3>{checkIns.slice(0, 3).map((entry) => <article className="check-in-entry" key={entry.id}><div><strong>{ui(language, entry.mood)} · {entry.severity}/10</strong><time>{new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.at))}</time></div><p>{entry.note}</p></article>)}</div>}</section><div className="notice-card"><Bluetooth size={20} /><p>{ui(language, 'Your phone step sensor provides real step counts. Blood pressure and body temperature need connected medical hardware; Arogyam leaves them blank until measured.')}</p></div><button className="widget-hint" onClick={() => onToast(ui(language, isNativeAndroid() ? 'Long-press your home screen, choose Widgets, then add Arogyam.' : 'The home-screen widget is available in the installed Android app.'))}><div className="widget-hint-icon"><Activity size={21} /></div><div><strong>{ui(language, 'Arogyam home-screen widget')}</strong><span>{ui(language, 'See steps and add 250 ml water without opening the app')}</span></div><ChevronRight size={19} /></button></div>;
}

function BandSetup({ language, connected, onBack, onConnect, onDisconnect }: LangProps & { connected: boolean; onBack: () => void; onConnect: () => Promise<void>; onDisconnect: () => void }) {
  return <div className="sub-page"><div className="page-title-row"><div><span className="eyebrow"><Bluetooth size={16} /> {ui(language, 'Hardware setup')}</span><h1>{ui(language, 'Connect your band')}</h1></div><IconButton label={ui(language, 'Back')} onClick={onBack}><X /></IconButton></div><div className="setup-band-hero"><div className="watch-art"><Bluetooth size={42} /></div><h2>{connected ? ui(language, 'Your band is connected') : ui(language, 'No readings until you connect')}</h2><p>{connected ? ui(language, 'Arogyam is ready to receive your real health information.') : ui(language, 'Arogyam never fills in fake numbers. Your cards stay at zero until your app or hardware gives us a reading.')}</p></div><div className="connection-steps"><div><span>1</span><div><strong>{ui(language, 'Use a supported browser')}</strong><p>{ui(language, 'Bluetooth works best in Chrome on Android.')}</p></div></div><div><span>2</span><div><strong>{ui(language, 'Turn on your band')}</strong><p>{ui(language, 'Keep it nearby with Bluetooth enabled.')}</p></div></div><div><span>3</span><div><strong>{ui(language, 'Connect and allow access')}</strong><p>{ui(language, 'Choose your band when the browser asks.')}</p></div></div></div>{connected ? <><div className="connected-message"><Check size={22} /> {ui(language, 'Band connected successfully')}</div><button className="outline-button full" onClick={onDisconnect}>{ui(language, 'Disconnect health band')}</button></> : <button className="primary-button full" onClick={onConnect}><Bluetooth size={21} /> {ui(language, 'Find my band')}</button>}<p className="bluetooth-note"><CircleHelp size={17} /> {ui(language, 'Your band needs the Arogyam service and data characteristic UUIDs shown in the project README.')}</p></div>;
}

function AIHelp({ language, copy, profile, health }: LangProps & { copy: (key: Parameters<typeof t>[1]) => string; profile: Profile; health: { heartRate: number; bloodPressure: string; temperature: string; stepsToday: number; waterToday: number } }) {
  const [chat, setChat] = useState(''); const [messages, setMessages] = useState<string[]>([]); const [loading, setLoading] = useState(false); const [shareHealthContext, setShareHealthContext] = useState(false);
  const send = async (prompt?: string) => {
    const userMessage = (prompt ?? chat).trim(); if (!userMessage || loading) return;
    setMessages((current) => [...current, userMessage]); setChat(''); setLoading(true);
    try {
      const payload = { message: userMessage, language, ...(shareHealthContext ? { profile: { age: profile.age, gender: profile.gender, height: profile.height, weight: profile.weight, conditions: profile.conditions, food: profile.food }, health } : {}) };
      const remoteUrl = import.meta.env.VITE_SUPABASE_URL ? `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-assistant` : '';
      const localUrl = '/functions/v1/ai-assistant';
      const primaryUrl = remoteUrl || (import.meta.env.DEV ? localUrl : '');
      if (!primaryUrl) throw new Error('AI_NOT_CONFIGURED');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) {
        headers['apikey'] = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
        const { data: { session } } = supabase ? await supabase.auth.getSession() : { data: { session: null } };
        if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`;
        else if (!import.meta.env.DEV) throw new Error('AI_NOT_SIGNED_IN');
      }
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 20000);
      let res: Response;
      try { res = await fetch(primaryUrl, { method: 'POST', headers, body: JSON.stringify(payload), signal: controller.signal }); }
      finally { window.clearTimeout(timeout); }
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const errorCode = data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : '';
        throw new Error(errorCode || (res.status === 401 || res.status === 403 ? 'AI_NOT_SIGNED_IN' : res.status === 404 ? 'AI_NOT_CONFIGURED' : 'AI_PROVIDER_UNAVAILABLE'));
      }
      if (!data || typeof data !== 'object' || !('reply' in data) || typeof (data as { reply: string }).reply !== 'string' || ('demo' in data && Boolean((data as { demo?: boolean }).demo)) ) throw new Error('AI_NOT_CONFIGURED');
      setMessages((current) => [...current, (data as { reply: string }).reply]);
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      const reply = code === 'AI_NOT_CONFIGURED'
        ? ui(language, 'Arogyam AI is missing its secure provider key. Ask the adult project owner to add GEMINI_API_KEY in Supabase Edge Function Secrets, then try again.')
        : code === 'AI_NOT_SIGNED_IN'
          ? ui(language, 'Your account session expired. Sign in again and retry.')
        : code === 'AI_PROVIDER_UNAVAILABLE'
          ? ui(language, 'The AI service is temporarily unavailable. Check your internet connection and try again.')
          : ui(language, 'Could not connect to Arogyam AI. Check Wi-Fi or mobile data and try again.');
      setMessages((current) => [...current, reply]);
    } finally { setLoading(false); }
  };
  const startVoice = () => { const SpeechRecognitionCtor = (window as unknown as { webkitSpeechRecognition?: new () => { lang: string; onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onerror: () => void; start: () => void } }).webkitSpeechRecognition; if (!SpeechRecognitionCtor) { setChat(ui(language, 'Voice input is not available in this browser.')); return; } const recognition = new SpeechRecognitionCtor(); recognition.lang = language === 'hi' ? 'hi-IN' : 'en-IN'; recognition.onresult = (event) => setChat(event.results[0][0].transcript); recognition.onerror = () => setChat(ui(language, 'Voice input was not heard. Please try again.')); recognition.start(); };
  return <div className="sub-page"><div className="page-title-row"><div><span className="eyebrow"><Sparkles size={16} /> {ui(language, 'Here to listen')}</span><h1>{copy('aiHelp')}</h1></div><div className="ai-spark"><Sparkles size={22} /></div></div><div className="ai-intro"><div className="ai-avatar"><Leaf size={31} /></div><div><h2>{ui(language, 'Namaste, I’m Arogyam AI')}</h2><p>{ui(language, 'Ask a question for a short answer based on your saved health details.')}</p></div></div><label className="ai-context-choice"><input type="checkbox" checked={shareHealthContext} onChange={(event) => setShareHealthContext(event.target.checked)} /><span>{ui(language, 'Include my health details with AI questions (optional)')}</span></label><p className="ai-privacy-note">{ui(language, 'Your question is sent to the configured AI service. Health details are included only when you turn this on.')}</p><div className="ai-actions"><button onClick={() => send(language === 'hi' ? 'मेरे लिए आज का एक आसान खाना बताओ।' : 'Give me one simple food tip for me today.')}><div className="action-icon peach"><Apple /></div><strong>{ui(language, 'My food plan')}</strong><span>{ui(language, 'One simple meal tip')}</span><ChevronRight /></button><button onClick={() => send(language === 'hi' ? 'मेरे पास किस तरह की चिकित्सा सहायता हो सकती है?' : 'What kind of healthcare should I look for near me?')}><div className="action-icon green"><Hospital /></div><strong>{ui(language, 'Find nearby care')}</strong><span>{ui(language, 'Get a simple care suggestion')}</span><ChevronRight /></button><button onClick={() => send(language === 'hi' ? 'मेरी सेहत की जानकारी देखकर एक आसान सलाह दो।' : 'Look at my health details and give me one simple tip.')}><div className="action-icon blue"><Activity /></div><strong>{ui(language, 'My health tip')}</strong><span>{ui(language, 'One personal suggestion')}</span><ChevronRight /></button></div><div className="chat-card"><div className="section-heading"><h2>{ui(language, 'Ask anything')}</h2><IconButton label={copy('readAloud')} onClick={() => speak(messages[messages.length - 1] || ui(language, 'Your health companion is ready to help'))}><Play size={18} /></IconButton></div><div className="chat-messages">{messages.length === 0 ? <div className="chat-empty"><CircleHelp size={28} /><p>{ui(language, 'Try: "What should I eat for a healthy heart?"')}</p></div> : messages.map((message, index) => <div className={index % 2 === 0 ? 'bubble user' : 'bubble assistant'} key={`${message}-${index}`}>{message}</div>)}{loading && <div className="bubble assistant">{ui(language, 'Thinking...')}</div>}</div><div className="chat-input"><button aria-label={ui(language, 'Use microphone')} onClick={startVoice}><Mic size={22} /></button><input value={chat} onChange={(event) => setChat(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && send()} placeholder={language === 'hi' ? 'अपना सवाल लिखें...' : 'Write your question...'} /><button onClick={() => send()} aria-label={ui(language, 'Send')}><ArrowRight size={22} /></button></div></div><p className="ai-disclaimer"><ShieldAlert size={17} /> {copy('aiNotice')}</p></div>;
}

function ProfileEditor({ language, profile, onClose, onSave, onReset }: LangProps & { profile: Profile; onClose: () => void; onSave: (profile: Profile) => void; onReset?: () => void }) {
  const [draft, setDraft] = useState<Profile>(profile);
  const [heightUnit, setHeightUnit] = useState<'cm' | 'ft'>('cm');
  const [waterUnit, setWaterUnit] = useState<'ml' | 'L'>('L');
  const update = (key: keyof Profile, value: string | number | string[]) => setDraft((current) => ({ ...current, [key]: value }));
  const totalInches = Math.round((Number(draft.height) || 0) / 2.54);
  const feet = Math.floor(totalInches / 12);
  const inches = totalInches % 12;
  const setHeightPart = (part: 'feet' | 'inches', value: string) => {
    const nextFeet = part === 'feet' ? Number(value || 0) : feet;
    const nextInches = part === 'inches' ? Number(value || 0) : inches;
    const total = nextFeet * 12 + nextInches;
    setDraft((current) => ({ ...current, height: value === '' && (part === 'feet' ? !inches : !feet) ? '' : String(Math.round(total * 2.54)) }));
  };
  const waterValue = draft.water ? String(waterUnit === 'L' ? draft.water / 1000 : draft.water) : '';
  const setWaterValue = (value: string) => update('water', Math.round(Number(value || 0) * (waterUnit === 'L' ? 1000 : 1)));
  return <div className="modal-backdrop"><div className="modal-sheet profile-editor"><div className="modal-header"><div><span className="eyebrow">{ui(language, 'Your details')}</span><h2>{ui(language, 'Edit my information')}</h2></div><IconButton label={ui(language, 'Close')} onClick={onClose}><X /></IconButton></div>
    <label>{ui(language, 'Name')}<input value={draft.name} onChange={(event) => update('name', event.target.value)} /></label>
    <div className="two-columns"><label>{ui(language, 'Age')}<input type="number" value={draft.age} onChange={(event) => update('age', event.target.value)} /></label><label>{ui(language, 'Gender')}<select value={draft.gender} onChange={(event) => update('gender', event.target.value)}><option value="">{ui(language, 'Choose')}</option><option>{ui(language, 'Female')}</option><option>{ui(language, 'Male')}</option><option>{ui(language, 'Other')}</option></select></label></div>
    <div className="two-columns"><div className="profile-unit-field"><span className="profile-label">{t(language, 'height')}</span><UnitSelect label={ui(language, 'Height unit')} value={heightUnit} options={[{ value: 'cm', label: ui(language, 'Centimeters (cm)') }, { value: 'ft', label: ui(language, 'Feet & inches') }]} onChange={setHeightUnit} />{heightUnit === 'cm' ? <div className="input-unit-wrap"><input aria-label={ui(language, 'Height in centimeters')} type="number" min="1" value={draft.height} placeholder={ui(language, 'e.g. 170')} onChange={(event) => update('height', event.target.value)} /><span className="input-unit-badge">cm</span></div> : <div className="measurement-pair"><label><span>{ui(language, 'Feet')}</span><input aria-label={ui(language, 'Feet')} type="number" min="0" max="8" value={draft.height ? String(feet) : ''} placeholder="5" onChange={(event) => setHeightPart('feet', event.target.value)} /></label><label><span>{ui(language, 'Inches')}</span><input aria-label={ui(language, 'Inches')} type="number" min="0" max="11" value={draft.height ? String(inches) : ''} placeholder="6" onChange={(event) => setHeightPart('inches', event.target.value)} /></label></div>}<p className="unit-hint">{ui(language, 'Height conversion hint')}</p></div><label>{ui(language, 'Weight in kg')}<input type="number" value={draft.weight} onChange={(event) => update('weight', event.target.value)} /></label></div>
    <div className="profile-condition-field"><span className="profile-label">{ui(language, 'Health condition')}</span><ConditionPicker language={language} value={draft.conditions} onChange={(conditions) => update('conditions', conditions)} /></div>
    <label>{ui(language, 'Food preference')}<select value={draft.food} onChange={(event) => update('food', event.target.value)}><option value="">{ui(language, 'Choose')}</option><option>{ui(language, 'Vegetarian')}</option><option>{ui(language, 'Non-vegetarian')}</option><option>{ui(language, 'Vegan')}</option></select></label>
    <div className="two-columns"><label>{ui(language, 'Daily steps')}<input type="number" value={draft.steps} onChange={(event) => update('steps', Number(event.target.value))} /></label><div className="profile-unit-field"><span className="profile-label">{t(language, 'waterGoal')}</span><UnitSelect label={ui(language, 'Water unit')} value={waterUnit} options={[{ value: 'ml', label: ui(language, 'Millilitres (ml)') }, { value: 'L', label: ui(language, 'Litres (L)') }]} onChange={setWaterUnit} /><div className="input-unit-wrap"><input aria-label={ui(language, 'Daily water goal')} type="number" min="0" step={waterUnit === 'L' ? '0.1' : '50'} value={waterValue} placeholder={ui(language, waterUnit === 'L' ? 'e.g. 2 or 2.5' : 'e.g. 2000')} onChange={(event) => setWaterValue(event.target.value)} /><span className="input-unit-badge">{waterUnit}</span></div><p className="unit-hint">{ui(language, 'Water conversion hint')}</p></div></div>
    <div className="profile-divider"><span>{ui(language, 'Emergency nominee')}</span></div><label>{ui(language, 'Nominee name')}<input value={draft.nominee} onChange={(event) => update('nominee', event.target.value)} /></label><div className="two-columns"><label>{ui(language, 'Relationship')}<input value={draft.relationship} onChange={(event) => update('relationship', event.target.value)} /></label><label>{ui(language, 'Phone')}<input type="tel" value={draft.phone} onChange={(event) => update('phone', event.target.value)} /></label></div>
    <button className="primary-button full" onClick={() => onSave(draft)}><Save size={20} /> {ui(language, 'Save information')}</button>{onReset && <button type="button" className="text-button" style={{ marginTop: '8px' }} onClick={() => { if (window.confirm(ui(language, 'Start setup questionnaire from the beginning?'))) onReset(); }}><RotateCcw size={16} /> {ui(language, 'Redo setup questionnaire')}</button>}</div></div>;
}

function AppointmentManager({ language, appointments, onClose, onSave, onDelete }: LangProps & { appointments: Appointment[]; onClose: () => void; onSave: (appointment: Appointment) => void; onDelete: (id: number) => void }) {
  const [draft, setDraft] = useState<Appointment | null>(null);
  const [form, setForm] = useState({ title: '', doctor: '', location: '', date: '', time: '09:00', notes: '', reminderMinutes: 60 });
  const beginAdd = () => { setDraft(null); setForm({ title: '', doctor: '', location: '', date: '', time: '09:00', notes: '', reminderMinutes: 60 }); };
  const edit = (appointment: Appointment) => { setDraft(appointment); setForm({ title: appointment.title, doctor: appointment.doctor, location: appointment.location, date: appointment.date, time: appointment.time, notes: appointment.notes ?? '', reminderMinutes: appointment.reminderMinutes ?? 60 }); };
  const save = (event: React.FormEvent) => { event.preventDefault(); if (!form.title.trim() || !form.date || !form.time) return; onSave({ id: draft?.id ?? Date.now(), ...form, title: form.title.trim(), doctor: form.doctor.trim(), location: form.location.trim() }); beginAdd(); };
  const addToCalendar = (appointment: Appointment) => {
    const start = new Date(`${appointment.date}T${appointment.time}`);
    const end = new Date(start.getTime() + 30 * 60_000);
    const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, '\\$&');
    const content = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Arogyam//Appointments//EN', 'BEGIN:VEVENT', `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, `SUMMARY:${escape(appointment.title)}`, `LOCATION:${escape(appointment.location)}`, `DESCRIPTION:${escape([appointment.doctor, appointment.notes].filter(Boolean).join(' — '))}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' })); link.download = 'arogyam-appointment.ics'; link.click(); URL.revokeObjectURL(link.href);
  };
  return <div className="modal-backdrop"><div className="modal-sheet appointment-manager"><div className="modal-header"><div><span className="eyebrow">{ui(language, 'Health planner')}</span><h2>{ui(language, 'Appointments')}</h2></div><IconButton label={ui(language, 'Close')} onClick={onClose}><X /></IconButton></div>
    {appointments.length > 0 && <div className="appointment-list">{[...appointments].sort((a, b) => new Date(`${a.date}T${a.time}`).getTime() - new Date(`${b.date}T${b.time}`).getTime()).map((appointment) => <div className="appointment-row" key={appointment.id}><button type="button" onClick={() => edit(appointment)}><strong>{appointment.title}</strong><span>{appointment.date} · {formatTime(appointment.time)}</span><small>{[appointment.doctor, appointment.location].filter(Boolean).join(' · ')}</small>{appointment.notes && <small>{appointment.notes}</small>}</button>{new Date(`${appointment.date}T${appointment.time}`) >= new Date() && <button type="button" className="appointment-delete" aria-label={ui(language, 'Add to calendar')} onClick={() => addToCalendar(appointment)}><CalendarPlus size={18} /></button>}<button type="button" className="appointment-delete" aria-label={ui(language, 'Delete appointment')} onClick={() => onDelete(appointment.id)}><Trash2 size={18} /></button></div>)}</div>}
    <form className="appointment-form" onSubmit={save}><h3>{ui(language, draft ? 'Edit appointment' : 'Add appointment')}</h3>
      <label>{ui(language, 'Appointment title')}<input required value={form.title} placeholder={ui(language, 'For example, doctor visit')} onChange={(event) => setForm((value) => ({ ...value, title: event.target.value }))} /></label>
      <div className="two-columns"><label>{ui(language, 'Date')}<input required type="date" min={localDayKey()} value={form.date} onChange={(event) => setForm((value) => ({ ...value, date: event.target.value }))} /></label><label>{ui(language, 'Time')}<input required type="time" value={form.time} onChange={(event) => setForm((value) => ({ ...value, time: event.target.value }))} /></label></div>
      <label>{ui(language, 'Doctor or clinic')}<input value={form.doctor} placeholder={ui(language, 'Optional')} onChange={(event) => setForm((value) => ({ ...value, doctor: event.target.value }))} /></label>
      <label>{ui(language, 'Location')}<input value={form.location} placeholder={ui(language, 'Optional')} onChange={(event) => setForm((value) => ({ ...value, location: event.target.value }))} /></label>
      <label>{ui(language, 'Notes')}<textarea value={form.notes} rows={3} placeholder={ui(language, 'Optional')} onChange={(event) => setForm((value) => ({ ...value, notes: event.target.value }))} /></label>
      <label>{ui(language, 'Reminder')}<select value={form.reminderMinutes} onChange={(event) => setForm((value) => ({ ...value, reminderMinutes: Number(event.target.value) }))}><option value={0}>{ui(language, 'No reminder')}</option><option value={60}>{ui(language, '1 hour before')}</option><option value={1440}>{ui(language, '1 day before')}</option><option value={1500}>{ui(language, '1 day and 1 hour before')}</option></select></label>
      <button className="primary-button full" type="submit"><Save size={18} /> {ui(language, 'Save appointment')}</button>
      {draft && <button className="text-button" type="button" onClick={beginAdd}>{ui(language, 'Add another appointment')}</button>}
    </form>
  </div></div>;
}

function ProfileCompletionPrompt({ language, onComplete, onLater }: LangProps & { onComplete: () => void; onLater: () => void }) {
  return <div className="profile-prompt-backdrop"><div className="profile-prompt"><div className="profile-prompt-icon"><HeartPulse size={28} /></div><h2>{ui(language, 'Complete your health profile')}</h2><p>{ui(language, 'Add your basic details and health conditions so your goals and health tips fit you better. You can change them any time.')}</p><button className="primary-button full" onClick={onComplete}>{ui(language, 'Fill in my details')}</button><button className="text-button" onClick={onLater}>{ui(language, 'Maybe later')}</button></div></div>;
}

function More({ language, profile, largeText, setLargeText, onLanguage, onEmergency, onEditProfile, onResetProfile, accountLabel, syncEnabled, onManageAccount, onSignOut }: LangProps & { profile: Profile; largeText: boolean; setLargeText: React.Dispatch<React.SetStateAction<boolean>>; onLanguage: () => void; onEmergency: () => void; onEditProfile: () => void; onResetProfile: () => void; accountLabel: string | null; syncEnabled: boolean; onManageAccount: () => void; onSignOut: () => void }) {
  return <div className="sub-page"><div className="page-title-row"><div><span className="eyebrow"><Menu size={16} /> {ui(language, 'Your space')}</span><h1>{t(language, 'more')}</h1></div><IconButton label={ui(language, 'Edit information')} onClick={onEditProfile}><Settings /></IconButton></div><button className="profile-card profile-card-button" onClick={onEditProfile}><div className="profile-avatar">{profile.name.slice(0, 1) || '?'}</div><div><h2>{profile.name || ui(language, 'Your information')}</h2><p>{profile.age ? `${profile.age} ${language === 'hi' ? 'साल' : 'years'} · ${ui(language, profile.food) || ui(language, 'Food preference not set')}` : ui(language, 'Tap to add your details')}</p><span><MapPin size={15} /> {syncEnabled ? ui(language, 'Synced to your account') : ui(language, 'Stored on this phone')}</span></div><ChevronRight /></button><div className="settings-list"><button onClick={onManageAccount}><div className="setting-icon"><Cloud /></div><div><strong>{ui(language, 'Account and sync')}</strong><span>{accountLabel || ui(language, 'Local only')} · {ui(language, syncEnabled ? 'Secure sync is on' : 'Cloud sync is off')}</span></div><ChevronRight /></button><button onClick={() => setLargeText(!largeText)}><div className="setting-icon"><Weight /></div><div><strong>{ui(language, 'Large text')}</strong><span>{ui(language, 'Make words easier to read')}</span></div><span className={`switch small ${largeText ? 'on' : ''}`}><i /></span></button><button onClick={onLanguage}><div className="setting-icon"><Languages /></div><div><strong>{ui(language, 'Language')}</strong><span>{ui(language, language === 'en' ? 'English' : 'हिन्दी')} · {ui(language, 'Tap to change')}</span></div><ChevronRight /></button><button onClick={onResetProfile}><div className="setting-icon"><RotateCcw /></div><div><strong>{ui(language, 'Redo personal setup')}</strong><span>{ui(language, 'Restart step-by-step setup questions')}</span></div><ChevronRight /></button><button onClick={onEmergency}><div className="setting-icon danger"><ShieldAlert /></div><div><strong>{ui(language, 'Emergency help options')}</strong><span>{ui(language, 'Choose who to contact')}</span></div><ChevronRight /></button>{accountLabel && <button onClick={onSignOut}><div className="setting-icon danger"><LogOut /></div><div><strong>{ui(language, 'Sign out')}</strong><span>{ui(language, 'Sign out of your Arogyam account on this device')}</span></div></button>}</div><button className="emergency-contact emergency-contact-button" onClick={onEditProfile}><div className="contact-icon"><Phone /></div><div><span>{ui(language, 'Emergency nominee')}</span><strong>{profile.nominee || ui(language, 'Add a nominee')}</strong><p>{profile.relationship || ui(language, 'Relationship')} · {profile.phone || ui(language, 'Phone number')}</p></div><ChevronRight /></button><div className="numbers-card"><div><strong>{ui(language, 'Need help now?')}</strong><span>{ui(language, 'Emergency numbers')}</span></div><a href="tel:112"><Phone size={19} /> 112</a><a href="tel:108"><Phone size={19} /> 108</a></div></div>;
}

function Emergency({ language, profile, onClose }: LangProps & { profile: Profile; onClose: () => void }) {
  const phone = profile.phone.replace(/[^+\d]/g, '');
  const message = encodeURIComponent(`Hello ${profile.nominee}, I may need help. Please call me.`);
  return <div className="emergency-overlay"><div className="emergency-top"><ShieldAlert size={45} /><span>{ui(language, 'Emergency options')}</span></div><h1>{ui(language, 'Choose who to contact')}</h1><p>{ui(language, 'Arogyam will not call or message anyone unless you choose an action below.')}</p><a className="help-button" href="tel:112"><Phone size={23} /> {ui(language, 'Call emergency services')} · 112</a>{phone && <a className="help-button" href={`tel:${phone}`}><Phone size={23} /> {ui(language, 'Call my emergency contact')}</a>}{phone && <a className="sms-link" href={`sms:${phone}?body=${message}`}>{ui(language, 'Send a message to')} {profile.nominee || ui(language, 'my emergency contact')}</a>}<button className="okay-button" onClick={onClose}><Check size={23} /> {ui(language, 'Close')}</button></div>;
}

export default App;
