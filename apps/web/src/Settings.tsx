import { FeatureChoices } from './FeatureChoices';
import {InterfaceLanguageButton} from './InterfaceLanguageButton';
import {ui,productLabel} from './interface-language';
import { Link } from 'react-router-dom';
import { useState, type FormEvent } from 'react';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { businessPacks, marketPacks, type BusinessType, type MarketCode, type MessageLanguage } from '@mise/core/packs';
import { formatMoney } from '@mise/core/money';
import type { SetupInput, SetupSnapshot } from '@mise/core/models';
import c from './interface-language';
import { db } from './data/db';
import {MarketGuide} from './MarketGuide';

export function Settings({ setup,shopLinksEnabled=false }: { setup: SetupSnapshot;shopLinksEnabled?:boolean }) {
  const [input, setInput] = useState<SetupInput>(() => ({ businessType: setup.business.businessType, marketCode: setup.business.marketCode, name: setup.business.name, phone: setup.owner.phone??'', outletName: setup.outlet.name, address: setup.outlet.address, timezone: setup.outlet.timezone, currency: setup.outlet.currency, language: setup.business.languages.length > 1 ? 'both' : setup.business.languages[0] }));
  const [edited,setEdited]=useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  function field<K extends keyof SetupInput>(key: K, value: SetupInput[K]) { setInput(before => ({ ...before, [key]: value })); setSaved(false); }
  async function save(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(''); setSaved(false);
    try { await db.saveSetup(input); setSaved(true);setEdited(false); }
    catch (error) { setError(error instanceof Error ? productLabel(error.message) : c.storageHelp); }
    finally { setSaving(false); }
  }
  if(setup.owner.role!=='owner')return <><header className="app-page-heading"><h1>{c.settings}</h1><InterfaceLanguageButton disabled={edited||saving}/></header><Card className="app-panel"><p>{ui("Only an owner can change shop details.")}</p>{shopLinksEnabled?<Link className="button button-secondary" to="/settings/shop-link">{ui("Shop link")}</Link>:null}</Card></>;
  return <><header className="app-page-heading"><h1>{c.settings}</h1><InterfaceLanguageButton disabled={edited||saving}/><p>{c.thisDevice}</p>{shopLinksEnabled?<Link className="button button-secondary" to="/settings/shop-link">{ui("Shop link")}</Link>:null}</header><form className="settings-form" onChange={()=>setEdited(true)} onSubmit={save}>
    <Card className="app-panel"><h2>{c.businessSettings}</h2><div className="form-fields"><label>{c.business}<select value={input.businessType} onChange={event => field('businessType', event.target.value as BusinessType)}>{Object.entries(businessPacks).map(([key, pack]) => <option key={key} value={key}>{productLabel(pack['biz/type'])}</option>)}</select></label><label>{c.shopName}<input value={input.name} maxLength={80} autoComplete="organization" onChange={event => field('name', event.target.value)} required /></label><label>{c.phone}<input type="tel" value={input.phone} autoComplete="tel" onChange={event => field('phone', event.target.value)} required /></label><label>{c.outlet}<input value={input.outletName} maxLength={80} onChange={event => field('outletName', event.target.value)} required /></label><label>{c.address}<input value={input.address} autoComplete="street-address" placeholder={productLabel(marketPacks[input.marketCode]['address/style'])} maxLength={250} onChange={event => field('address', event.target.value)} /></label></div></Card>
    <Card className="app-panel"><h2>{c.marketSettings}</h2><div className="form-fields"><label>{c.market}<select value={input.marketCode} onChange={event => { const marketCode = event.target.value as MarketCode; const pack = marketPacks[marketCode]; setInput(before => ({ ...before, marketCode, currency: pack['currency/code'], timezone: pack.timezone })); setSaved(false); }}>{Object.entries(marketPacks).map(([key, pack]) => <option key={key} value={key}>{productLabel(pack['market/name'])}</option>)}</select></label><label>{c.language}<select value={input.language} onChange={event => field('language', event.target.value as MessageLanguage)}>{c.languages.map(language => <option key={language.value} value={language.value}>{language.label}</option>)}</select></label><label>{c.currency}<select value={input.currency} onChange={event => field('currency', event.target.value)}>{['BDT', 'INR', 'IDR', 'KES', 'USD'].map(currency => <option key={currency}>{currency}</option>)}</select></label><label>{c.timezone}<input value={input.timezone} onChange={event => field('timezone', event.target.value)} required /></label></div><p className="currency-preview">{c.currencyPreview}<strong>{formatMoney(11284000, input.currency || 'USD')}</strong></p><p>{c.currencyNote}</p><MarketGuide code={input.marketCode}/></Card>
    {error ? <p role="alert" className="form-error">{error}</p> : null}{saved ? <p role="status">{c.saved}</p> : null}<Button type="submit" disabled={saving}>{saving ? c.saving : c.save}</Button>
  </form><FeatureChoices disabled={edited||saving}/></>;
}
