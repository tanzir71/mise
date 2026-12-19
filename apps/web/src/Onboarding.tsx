import { FeatureChoices } from './FeatureChoices';
import {InterfaceLanguageButton} from './InterfaceLanguageButton';
import {ui,productLabel,stepText} from './interface-language';
import { InstallHint } from './InstallHint';
import { useState, type FormEvent } from 'react';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { businessPacks, marketPacks, defaultMarket, type BusinessType, type MarketCode } from '@mise/core/packs';
import c from './interface-language';
import { db } from './data/db';
import {MarketChoice} from './MarketGuide';
import {marketTimezone} from '@mise/core/market-guide';
import {SavedShareNotice} from './SavedShareNotice';
import {Link} from 'react-router-dom';
import {useOwnerTasksEnabled} from './owner-tasks-context';

export function Onboarding({onRestore,onJoin,showInstall=false}:{onRestore?:()=>void;onJoin?:()=>void;showInstall?:boolean}) {
  const ownerTasksEnabled=useOwnerTasksEnabled();
  const [step, setStep] = useState(0);
  const [business, setBusiness] = useState<BusinessType>('corner_shop');
  const [market, setMarket] = useState<MarketCode>(() => defaultMarket(Intl.DateTimeFormat().resolvedOptions().timeZone));
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    if (step < 2) { setStep(value => value + 1); return; }
    setSaving(true);
    try { await db.saveSetup({ businessType: business, marketCode: market, name, phone, timezone:marketTimezone(market,Intl.DateTimeFormat().resolvedOptions().timeZone) }); }
    catch (error) { setError(error instanceof Error ? productLabel(error.message) : c.storageHelp); }
    finally { setSaving(false); }
  }
  return <main id="main" className="onboarding">
    <a className="app-wordmark" href={import.meta.env.BASE_URL}><img src={`${import.meta.env.BASE_URL}mise-mark.svg`} width="24" height="24" alt="" />mise</a>
    {step===0&&<InterfaceLanguageButton/>}<header><h1>{c.gettingStarted}</h1><p>{stepText(step+1)} · {c.minute}</p></header>
    {ownerTasksEnabled?<p><Link to="/settings/tasks/recovery">{ui("Saved task requests from any outlet")}</Link></p>:null}
    <SavedShareNotice purpose="setup"/>
    <progress max="3" value={step + 1} aria-label={stepText(step+1)} />
    <form onSubmit={submit} aria-label={c.gettingStarted}>
      <Card className="onboarding-card"><h2 tabIndex={-1} key={step}>{c.onboarding[step].title}</h2><p>{c.onboarding[step].lead}</p>
        {step === 0 ? <fieldset className="business-choices"><legend className="sr-only">{c.business}</legend>{Object.entries(businessPacks).map(([key, pack]) => <label className={`choice-card ${business === key ? 'selected' : ''}`} key={key}><input type="radio" name="business" value={key} checked={business === key} onChange={() => setBusiness(key as BusinessType)} /><span><strong>{productLabel(pack['biz/type'])}</strong><small>{c.businessHints[key as BusinessType]}</small></span></label>)}</fieldset> : null}
        {step === 1 ? <fieldset className="market-choices"><legend className="sr-only">{c.market}</legend>{Object.keys(marketPacks).map(key => <label className={`choice-card ${market === key ? 'selected' : ''}`} key={key}><input type="radio" name="market" value={key} checked={market === key} onChange={() => setMarket(key as MarketCode)} /><MarketChoice code={key as MarketCode}/></label>)}</fieldset> : null}
        {step === 2 ? <div className="form-fields"><label>{c.shopName}<input name="shopName" autoComplete="organization" value={name} maxLength={80} onChange={event => setName(event.target.value)} required autoFocus /></label><label>{c.phone}<input type="tel" name="phone" autoComplete="tel" placeholder={marketPacks[market]['phone/format']} value={phone} onChange={event => setPhone(event.target.value)} required /></label></div> : null}
      </Card>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="onboarding-actions">{step > 0 ? <Button kind="secondary" type="button" onClick={() => { setStep(value => value - 1); setError(''); }} disabled={saving}>{c.back}</Button> : null}<Button type="submit" disabled={saving}>{saving ? c.saving : step === 2 ? c.open : c.next}</Button></div>
    </form>
    {onJoin ? <Button type="button" kind="secondary" onClick={onJoin}>{ui("Join an existing outlet")}</Button> : null}
    {onRestore ? <Button type="button" kind="ghost" onClick={onRestore}>{ui("Restore a backup")}</Button> : null}
    {step===0 && <FeatureChoices disabled={saving}/>}
    {showInstall ? <InstallHint/> : null}
  </main>;
}
