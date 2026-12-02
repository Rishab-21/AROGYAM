import { useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { ArrowRight, Eye, EyeOff, LockKeyhole, Phone, ShieldCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase';

type Props = { user: User | null; onContinue: () => void; onUseAnotherAccount: () => void };
type Mode = 'sign-in' | 'sign-up';
type Country = { iso: string; name: string; dial: string };
const CERTIFICATE_MAX_BYTES = 2 * 1024 * 1024;
const DOCTOR_SPECIALIZATIONS = [
  'General Physician', 'Cardiology', 'Dermatology', 'Pediatrics', 'Gynecology & Obstetrics',
  'Orthopedics', 'Neurology', 'Psychiatry', 'Ophthalmology', 'ENT', 'Dentistry',
  'Gastroenterology', 'Endocrinology', 'Pulmonology', 'Nephrology', 'Urology', 'Oncology', 'Other',
];
const NURSE_SPECIALIZATIONS = [
  'General Nursing', 'Critical Care / ICU', 'Emergency Nursing', 'Pediatric Nursing',
  'Maternity Nursing', 'Geriatric Nursing', 'Mental Health Nursing', 'Community Health Nursing',
  'Oncology Nursing', 'Home Care Nursing', 'Other',
];

const COUNTRIES: Country[] = [
  { iso: 'IN', name: 'India', dial: '+91' }, { iso: 'NP', name: 'Nepal', dial: '+977' },
  { iso: 'US', name: 'United States', dial: '+1' }, { iso: 'CA', name: 'Canada', dial: '+1' },
  { iso: 'GB', name: 'United Kingdom', dial: '+44' }, { iso: 'AU', name: 'Australia', dial: '+61' },
  { iso: 'NZ', name: 'New Zealand', dial: '+64' }, { iso: 'AE', name: 'United Arab Emirates', dial: '+971' },
  { iso: 'SA', name: 'Saudi Arabia', dial: '+966' }, { iso: 'QA', name: 'Qatar', dial: '+974' },
  { iso: 'BD', name: 'Bangladesh', dial: '+880' }, { iso: 'PK', name: 'Pakistan', dial: '+92' },
  { iso: 'LK', name: 'Sri Lanka', dial: '+94' }, { iso: 'BT', name: 'Bhutan', dial: '+975' },
  { iso: 'SG', name: 'Singapore', dial: '+65' }, { iso: 'MY', name: 'Malaysia', dial: '+60' },
  { iso: 'ID', name: 'Indonesia', dial: '+62' }, { iso: 'PH', name: 'Philippines', dial: '+63' },
  { iso: 'TH', name: 'Thailand', dial: '+66' }, { iso: 'VN', name: 'Vietnam', dial: '+84' },
  { iso: 'CN', name: 'China', dial: '+86' }, { iso: 'JP', name: 'Japan', dial: '+81' },
  { iso: 'KR', name: 'South Korea', dial: '+82' }, { iso: 'HK', name: 'Hong Kong', dial: '+852' },
  { iso: 'DE', name: 'Germany', dial: '+49' }, { iso: 'FR', name: 'France', dial: '+33' },
  { iso: 'IT', name: 'Italy', dial: '+39' }, { iso: 'ES', name: 'Spain', dial: '+34' },
  { iso: 'PT', name: 'Portugal', dial: '+351' }, { iso: 'NL', name: 'Netherlands', dial: '+31' },
  { iso: 'BE', name: 'Belgium', dial: '+32' }, { iso: 'CH', name: 'Switzerland', dial: '+41' },
  { iso: 'AT', name: 'Austria', dial: '+43' }, { iso: 'SE', name: 'Sweden', dial: '+46' },
  { iso: 'NO', name: 'Norway', dial: '+47' }, { iso: 'DK', name: 'Denmark', dial: '+45' },
  { iso: 'FI', name: 'Finland', dial: '+358' }, { iso: 'IE', name: 'Ireland', dial: '+353' },
  { iso: 'PL', name: 'Poland', dial: '+48' }, { iso: 'GR', name: 'Greece', dial: '+30' },
  { iso: 'TR', name: 'Turkey', dial: '+90' }, { iso: 'IL', name: 'Israel', dial: '+972' },
  { iso: 'ZA', name: 'South Africa', dial: '+27' }, { iso: 'NG', name: 'Nigeria', dial: '+234' },
  { iso: 'KE', name: 'Kenya', dial: '+254' }, { iso: 'EG', name: 'Egypt', dial: '+20' },
  { iso: 'BR', name: 'Brazil', dial: '+55' }, { iso: 'MX', name: 'Mexico', dial: '+52' },
  { iso: 'AR', name: 'Argentina', dial: '+54' }, { iso: 'CL', name: 'Chile', dial: '+56' },
  { iso: 'CO', name: 'Colombia', dial: '+57' }, { iso: 'RU', name: 'Russia', dial: '+7' },
  { iso: 'UA', name: 'Ukraine', dial: '+380' }, { iso: 'CZ', name: 'Czechia', dial: '+420' },
  { iso: 'RO', name: 'Romania', dial: '+40' }, { iso: 'HU', name: 'Hungary', dial: '+36' },
  { iso: 'IS', name: 'Iceland', dial: '+354' }, { iso: 'AF', name: 'Afghanistan', dial: '+93' },
];

function flagFor(iso: string) { return String.fromCodePoint(...[...iso].map((char) => char.charCodeAt(0) + 127397)); }

function normalizePhone(value: string, country: Country): string {
  let digits = value.replace(/\D/g, '');
  if (country.iso !== 'IT') digits = digits.replace(/^0+/, '');
  const full = `${country.dial}${digits}`;
  if (digits.length < 6 || digits.length > 14 || !/^\+[1-9]\d{7,14}$/.test(full)) {
    throw new Error(`Enter a valid ${country.name} phone number without the country code.`);
  }
  return full;
}

function loginEmailForPhone(phone: string) {
  return `phone-${phone.replace(/\D/g, '')}@account.arogyam.invalid`;
}

export default function PhoneAuthScreen({ user, onContinue, onUseAnotherAccount }: Props) {
  const [mode, setMode] = useState<Mode>('sign-in');
  const [phone, setPhone] = useState('');
  const [countryIso, setCountryIso] = useState('IN');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [accountType, setAccountType] = useState<'patient' | 'citizen' | 'doctor' | 'nurse'>('patient');
  const [professionalName, setProfessionalName] = useState('');
  const [specialization, setSpecialization] = useState('');
  const [customSpecialization, setCustomSpecialization] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [workplace, setWorkplace] = useState('');
  const [certificate, setCertificate] = useState<File | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setMessage('');
    if (!supabase) { setMessage('This app build is missing its Supabase project settings.'); return; }
    if (mode === 'sign-up' && password !== confirmPassword) { setMessage('The passwords do not match.'); return; }
    if (password.length < 8) { setMessage('Use a password with at least 8 characters.'); return; }
    setBusy(true);
    try {
      const country = COUNTRIES.find((item) => item.iso === countryIso) ?? COUNTRIES[0];
      const normalizedPhone = normalizePhone(phone, country);
      const loginEmail = loginEmailForPhone(normalizedPhone);
      if (mode === 'sign-up') {
        const professionalType = accountType === 'doctor' || accountType === 'nurse';
        const finalSpecialization = specialization === 'Other' ? customSpecialization.trim() : specialization;
        if (professionalType && (!professionalName.trim() || !finalSpecialization || !registrationNumber.trim() || !workplace.trim() || !certificate)) {
          throw new Error('Complete every professional verification field, including workplace and certificate.');
        }
        if (professionalType && certificate && certificate.size >= CERTIFICATE_MAX_BYTES) {
          throw new Error('The certificate must be smaller than 2 MB. Please choose a smaller PDF or image.');
        }
        if (professionalType && certificate && !['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(certificate.type)) {
          throw new Error('Upload a PDF, JPG, PNG, or WEBP certificate.');
        }
        const { data, error } = await supabase.functions.invoke<{ ok: boolean; error?: string }>('phone-account', {
          body: { phone: normalizedPhone, password, accountType: accountType === 'citizen' ? 'citizen' : 'patient' },
        });
        if (error) throw error;
        if (!data?.ok) throw new Error(data?.error || 'Could not create your account.');
        const { error: signInError } = await supabase.auth.signInWithPassword({ email: loginEmail, password });
        if (signInError) throw signInError;
        if (accountType === 'patient' || accountType === 'citizen') {
          const { data: sessionData } = await supabase.auth.getSession();
          const userId = sessionData.session?.user.id;
          if (userId) {
            const { error: roleError } = await supabase.from('user_roles').update({ role: accountType }).eq('user_id', userId);
            if (roleError) setMessage('Your account is ready. Role settings will finish after the account migration is installed.');
          }
        }
        if (['doctor', 'nurse'].includes(accountType) && certificate) {
          const { data: sessionData } = await supabase.auth.getSession();
          const userId = sessionData.session?.user.id;
          if (!userId) throw new Error('Your account was created. Sign in and submit your professional application from account settings.');
          const suffix = certificate.name.split('.').pop()?.toLowerCase() || 'bin';
          const certificatePath = `${userId}/${crypto.randomUUID()}.${suffix}`;
          const { error: uploadError } = await supabase.storage.from('professional-certificates').upload(certificatePath, certificate, { contentType: certificate.type, upsert: false });
          if (uploadError) throw new Error(`Your account was created, but the certificate could not be uploaded: ${uploadError.message}`);
          const { error: applicationError } = await supabase.from('professional_applications').insert({
            user_id: userId, role: accountType, full_name: professionalName.trim(), specialization: finalSpecialization,
            registration_number: registrationNumber.trim(), workplace: workplace.trim(), country_code: countryIso, certificate_path: certificatePath,
          });
          if (applicationError) throw new Error(`Your certificate was uploaded, but the review request could not be saved: ${applicationError.message}`);
          setMessage('Application submitted. Your account stays in patient mode until an administrator verifies your certificate.');
          onContinue();
          return;
        }
        setMessage('Account created. Opening your private health space…');
        onContinue();
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: loginEmail, password });
        if (error) throw error;
        setMessage('Signed in. Loading your saved data…');
        onContinue();
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not complete sign-in. Please check your details and try again.');
    } finally { setBusy(false); }
  };

  if (user) return <main className="auth-page"><section className="auth-card auth-card-continue">
    <img className="auth-logo" src="/IMG_1169.jpg" alt="Arogyam" />
    <span className="auth-kicker"><LockKeyhole size={15} /> YOUR PRIVATE HEALTH SPACE</span>
    <h1>Welcome back</h1><p className="auth-subtitle">Continue to your Arogyam account.</p>
    <div className="auth-phone-badge"><Phone size={18} /> {user.user_metadata?.phone_number || user.phone || 'Phone account'}</div>
    <button className="primary-button full auth-submit" onClick={onContinue}>Continue securely <ArrowRight size={19} /></button>
    <button className="text-button" onClick={onUseAnotherAccount}>Use another account</button>
  </section></main>;

  return <main className="auth-page"><section className="auth-card">
    <img className="auth-logo" src="/IMG_1169.jpg" alt="Arogyam" />
    <span className="auth-kicker"><LockKeyhole size={15} /> YOUR PRIVATE HEALTH SPACE</span>
    <h1>{mode === 'sign-in' ? 'Welcome to Arogyam' : 'Create your account'}</h1>
    <p className="auth-subtitle">{mode === 'sign-in' ? 'Sign in to see your health information on this device.' : 'Your account keeps your information available on your other devices.'}</p>
    <div className="auth-tabs" role="tablist" aria-label="Account access">
      <button type="button" role="tab" aria-selected={mode === 'sign-in'} className={mode === 'sign-in' ? 'active' : ''} onClick={() => { setMode('sign-in'); setMessage(''); }}>Log in</button>
      <button type="button" role="tab" aria-selected={mode === 'sign-up'} className={mode === 'sign-up' ? 'active' : ''} onClick={() => { setMode('sign-up'); setMessage(''); }}>Create account</button>
    </div>
    <form className="auth-form" onSubmit={(event) => void submit(event)}>
      {mode === 'sign-up' && <section className={`signup-role-section ${accountType === 'doctor' || accountType === 'nurse' ? 'professional-signup-section' : ''}`} aria-labelledby="signup-role-heading">
        <div className="signup-section-heading"><span className="signup-section-icon"><ShieldCheck size={18} /></span><div><strong id="signup-role-heading">Your account type</strong><small>Choose the option that describes you</small></div></div>
        <label className="auth-label"><span className="auth-label-title">I am joining as <span className="field-required">Required</span></span>
          <select value={accountType} onChange={(event) => { setAccountType(event.target.value as typeof accountType); setSpecialization(''); setCustomSpecialization(''); }}>
            <option value="patient">Patient</option><option value="citizen">Normal citizen</option>
            <option value="doctor">Doctor (verification required)</option><option value="nurse">Nurse (verification required)</option>
          </select>
        </label>
        {(accountType === 'doctor' || accountType === 'nurse') && <div className="professional-fields">
          <div className="professional-fields-title"><div><strong>Professional verification</strong><span>These required details are sent privately to an administrator for review.</span></div><b>Required</b></div>
          <label className="auth-label"><span className="auth-label-title">Professional full name <span className="field-required">Required</span></span>
            <input required autoComplete="name" value={professionalName} onChange={(event) => setProfessionalName(event.target.value)} maxLength={120} placeholder="Name as shown on your registration" />
          </label>
          <label className="auth-label"><span className="auth-label-title">Specialization <span className="field-required">Required</span></span>
            <select required value={specialization} onChange={(event) => { setSpecialization(event.target.value); setCustomSpecialization(''); }}>
              <option value="">Choose a recommended specialty</option>
              {(accountType === 'doctor' ? DOCTOR_SPECIALIZATIONS : NURSE_SPECIALIZATIONS).map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          {specialization === 'Other' && <label className="auth-label"><span className="auth-label-title">Your specialization <span className="field-required">Required</span></span>
            <input required value={customSpecialization} onChange={(event) => setCustomSpecialization(event.target.value)} maxLength={120} placeholder="Enter your specialty" />
          </label>}
          <label className="auth-label"><span className="auth-label-title">Professional registration number <span className="field-required">Required</span></span>
            <input required autoComplete="off" value={registrationNumber} onChange={(event) => setRegistrationNumber(event.target.value)} maxLength={100} placeholder="Number on your current certificate" />
          </label>
          <label className="auth-label"><span className="auth-label-title">Workplace (clinic, hospital, or organization) <span className="field-required">Required</span></span>
            <input required autoComplete="organization" value={workplace} onChange={(event) => setWorkplace(event.target.value)} maxLength={160} placeholder="Where you currently work" />
          </label>
          <label className="auth-label"><span className="auth-label-title">Registration certificate <span className="field-required">Required · under 2 MB</span></span>
            <input required type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(event) => {
              const selected = event.target.files?.[0] ?? null;
              if (selected && selected.size >= CERTIFICATE_MAX_BYTES) {
                setCertificate(null);
                event.target.value = '';
                setMessage('Certificate must be smaller than 2 MB. Choose a smaller PDF or image.');
              } else { setCertificate(selected); setMessage(''); }
            }} />
            <small className="field-help">PDF, JPG, PNG, or WEBP. Your document stays private during review.</small>
          </label>
          <p className="professional-privacy-note"><LockKeyhole size={15} /> Professional tools stay locked until an administrator verifies your registration.</p>
        </div>}
      </section>}
      <label className="auth-label">Phone number
        <span className="auth-phone-entry">
          <span className="auth-country-picker"><span aria-hidden="true">{flagFor(countryIso)}</span><select aria-label="Country" value={countryIso} onChange={(event) => setCountryIso(event.target.value)}>{COUNTRIES.map((country) => <option value={country.iso} key={country.iso}>{country.name} ({country.dial})</option>)}</select><strong>{COUNTRIES.find((country) => country.iso === countryIso)?.dial}</strong></span>
          <input className="auth-phone-number" type="tel" autoComplete="tel-national" inputMode="numeric" required value={phone} onChange={(event) => setPhone(event.target.value.replace(/[^\d\s()-]/g, ''))} placeholder="98765 43210" aria-label="Phone number without country code" />
        </span>
      </label>
      <label className="auth-label">Password
        <span className="auth-input-wrap"><LockKeyhole size={18} /><input type={showPassword ? 'text' : 'password'} autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'} minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} spellCheck={false} /></span>
      </label>
      {mode === 'sign-up' && <label className="auth-label">Confirm password
        <span className="auth-input-wrap"><LockKeyhole size={18} /><input type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} spellCheck={false} /></span>
      </label>}
      <button type="button" className="auth-show-password" onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}{showPassword ? 'Hide password' : 'Show password'}</button>
      <p className="auth-hint">Use at least 8 characters. Password managers and paste are supported.</p>
      <button className="primary-button full auth-submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'sign-in' ? 'Log in securely' : 'Create account'}<ArrowRight size={19} /></button>
    </form>
    {message && <p className={`auth-message ${message.includes('created, but') ? 'auth-warning' : ''}`} role="status">{message}</p>}
    <p className="auth-privacy">Your health profile, medicines, and appointments are saved in your private Supabase account.</p>
  </section></main>;
}
