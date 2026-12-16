import {ui,productLabel,bangla} from './interface-language';
import {QueueCoverage} from './PortalCoverage';
import {useDeskNotifications} from './desk-context';
import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button, Card, StatusWord } from '@mise/ui/primitives.tsx';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import { Modal } from '@mise/ui/Modal.tsx';
import { businessPacks } from '@mise/core/packs';
import { editableOrderPrices, isOrderFinished, nextOrderStatuses, orderFlows, orderSourceLabels, orderStatusLabels } from '@mise/core/orders';
import { orderAgeMinutes, orderIsLate, searchOrders } from '@mise/core/order-views';
import type { Order, OrderStatus, SetupSnapshot } from '@mise/core/models';
import { db } from './data/db';
import { errorText } from './khata-data';
import { advanceLabel, fulfilmentLabel, orderColumn, orderTone, paymentLabel } from './order-ui';
import { OrderDetail } from './OrderDetail';
import { OrderForm } from './OrderForm';
import { OrderPricing } from './OrderPricing';
import { OrderHandoff } from './OrderHandoff';
const PasteOrder=lazy(()=>import('./PasteOrder').then(module=>({default:module.PasteOrder})));
import {useShopDispatch} from './handoff-context';
const ShopDispatch=lazy(()=>import('./ShopDispatch'));
import './orders.css';

type View = 'live'|'scheduled'|'history';
export function Orders({setup,pasteEnabled=false,coverage=false}: {setup:SetupSnapshot;pasteEnabled?:boolean;coverage?:boolean}) {
  const [search]=useSearchParams(),dispatch=useShopDispatch()&&setup.business.businessType==='online_shop';
  const desk=useDeskNotifications(),alarmOrders=new Set(desk?.snapshot?.profile.tasks.tasks.map(task=>task.orderId)??[]);
  const {'*':path = ''} = useParams(), navigate = useNavigate(), [id,action] = path.split('/');
  const [query,setQuery] = useState(''), [view,setView] = useState<View>('live'), [status,setStatus] = useState<OrderStatus|'all'|'to-price'>('all');
  const [now,setNow] = useState(Date.now), [saving,setSaving] = useState(false), [error,setError] = useState(''), [message,setMessage] = useState(''), [warning,setWarning] = useState(false), [minutes,setMinutes] = useState(String(setup.outlet.orderWarningMinutes || 15)), [contact,setContact] = useState<Order|null>(null), busy = useRef(false);
  const data = useLiveQuery(async () => {const [orders,members] = await Promise.all([db.orders.where('outletId').equals(setup.outlet.id).toArray(),db.members.where('businessId').equals(setup.business.id).toArray()]);return {orders,members};},[setup.outlet.id,setup.business.id]);
  useEffect(() => {const timer = setInterval(() => setNow(Date.now()),15000);return () => clearInterval(timer);},[]);
  const records = data?.orders || [], open = records.filter(order => !isOrderFinished(order) || Boolean(order.payment.cancellation?.refundDue));
  const scheduled = open.filter(order => Boolean(order.scheduledFor && order.scheduledFor > now));
  const pool = view === 'history' ? records.filter(isOrderFinished) : view === 'scheduled' ? scheduled : open.filter(order => !order.scheduledFor || order.scheduledFor <= now);
  const searched = searchOrders(pool,query), visible = status === 'to-price' ? searched.filter(order => order.total === null) : status === 'all' ? searched : searched.filter(order => order.status === status);
  const statuses = [...new Set([...orderFlows[setup.business.businessType],...pool.map(order => order.status)])];
  const selected = id && id !== 'new' ? records.find(order => order.id === id) : visible[0];
  const owner = (order:Order) => data?.members.find(member => member.id === order.handledBy)?.name || setup.owner.name;
  const columns = setup.business.businessType === 'restaurant' ? [ui("New · confirm"),ui("Kitchen has it"),ui("Ready"),ui("Out / returns")] : setup.business.businessType === 'corner_shop' ? [ui("Requested · price"),ui("Accepted · packing"),ui("Ready"),ui("Delivering / returns")] : setup.business.businessType === 'food_stall' ? [ui("Ordered"),ui("Making"),ui("Ready · call out"),ui("Finished / refunds")] : [ui("New · confirm"),ui("Preparing"),ui("Packed · booked"),ui("With courier / returns")];
  async function write(operation:() => Promise<unknown>,success:string,after?:() => void) {
    if (busy.current) return;busy.current = true;setSaving(true);setError('');
    try {await operation();setMessage(success);after?.();}catch(error){setError(errorText(error));}finally{busy.current = false;setSaving(false);}
  }
  if(!id&&dispatch&&search.get('view')!=='all'){
    const loading=<p aria-busy="true">{ui("Opening shop orders…")}</p>;
    return data?<Suspense fallback={loading}><ShopDispatch key={setup.outlet.id} records={records} setup={setup} pasteEnabled={pasteEnabled}/></Suspense>:loading;
  }
  if(id==='paste'&&pasteEnabled)return <Suspense fallback={<p aria-busy="true">{ui("Opening paste review…")}</p>}><PasteOrder setup={setup} onSaved={order=>navigate(`/orders/${order.id}`)} onCancel={()=>navigate('/orders')}/></Suspense>;
  if (id === 'new') return <OrderForm setup={setup} onSaved={order => navigate(`/orders/${order.id}`)} onCancel={() => navigate('/orders')} />;
  if (id && !data) return <p aria-busy="true">{ui("Loading order…")}</p>;
  if (id && !selected) return alarmOrders.has(id)?<Card className="app-panel"><h1>{ui("This order is not saved here yet")}</h1><p>{ui("Its kitchen warning is still in Inbox. Connect to load orders on this device, or copy the warning to ask the kitchen.")}</p><div className="desk-actions"><Link className="button button-primary" to="/inbox">{ui("Back to Inbox")}</Link><Link className="button button-secondary" to="/settings/sync">{ui("Open Sync setup")}</Link></div></Card>:<Card className="app-panel"><h1>{ui("Order not found")}</h1><Link to="/orders">{ui("Back to orders")}</Link></Card>;
  if (selected && action === 'edit') return <OrderForm key={selected.id} setup={setup} order={selected} onSaved={order => navigate(`/orders/${order.id}`)} onCancel={() => navigate(`/orders/${selected.id}`)} />;
  if (selected && action === 'price') return editableOrderPrices(selected) ? <><OrderPricing key={selected.id} order={selected} onBack={() => navigate(`/orders/${selected.id}`)} onQuote={order => {setContact(order);navigate(`/orders/${order.id}`);}} /><Modal open={Boolean(contact)} variant="sheet" title={ui("Share order / price")} closeLabel={ui("Close")} onClose={() => setContact(null)}>{contact ? <OrderHandoff key={contact.id} order={contact} setup={setup} onDone={() => setContact(null)} /> : null}</Modal></> : <Card className="app-panel"><p>{ui("Prices cannot be changed at this stage.")}</p><Link to={`/orders/${selected.id}`}>{ui("Back to order")}</Link></Card>;
  function card(order:Order) {
    const late = orderIsLate(order,setup.outlet.orderWarningMinutes || 15,now), next = nextOrderStatuses(order)[0], corner = order.businessType === 'corner_shop';
    return <article key={order.id} className={`order-card${late ? ' late' : ''}${selected?.id === order.id ? ' selected' : ''}${corner ? ' corner' : ''}${alarmOrders.has(order.id)?' kitchen-alarm':''}`} aria-label={bangla ? `সারির অর্ডার ${order.number}` : `Queue order ${order.number}`} data-order-id={order.id} data-status={order.status}><header><Link to={`/orders/${order.id}`}><strong>{corner ? order.customer.name : order.number}</strong>{corner ? <small>{order.number}</small> : <span>{productLabel(orderSourceLabels[order.source])} · {fulfilmentLabel(order)}</span>}</Link><span className="order-age">{orderAgeMinutes(order,now)} {ui("min")}</span></header>
      <p className={corner && order.sourceText ? 'order-original-text' : ''} tabIndex={corner && order.sourceText ? 0 : undefined}>{corner && order.sourceText ? order.sourceText : order.lines.map(line => `${line.qty}× ${line.name}${line.unavailable ? ' '+ui("(out of stock)") : ''}`).join(', ')}</p>{corner ? <small>{productLabel(orderSourceLabels[order.source])} · {fulfilmentLabel(order)}{order.address ? ` · ${order.address}` : ''}</small> : null}<div className="order-card-status"><StatusWord tone={orderTone(order.status)}>{productLabel(orderStatusLabels[order.status])}</StatusWord><small>{ui("Handled by")} {owner(order)}</small></div><small>{paymentLabel(order)}</small>
      {alarmOrders.has(order.id)?<p className="order-kitchen-warning"><MiseIcon name="bell" size={14}/><Link to="/inbox">{ui("Kitchen has not acknowledged")}{desk?.fresh?'':' '+ui("· saved warning")}</Link></p>:null}
      <footer>{order.total === null && editableOrderPrices(order) ? <Link className="button button-primary" to={`/orders/${order.id}/price`}><MiseIcon name="calculator" size={14} />{ui("Price it")}</Link> : next ? <Button kind="secondary" disabled={saving} onClick={() => void write(() => db.changeOrderStatus(order.id,next,order.revision),`${order.number}: ${productLabel(orderStatusLabels[next])}.`)}>{advanceLabel(next)}</Button> : null}<Button kind="ghost" onClick={() => setContact(order)}><MiseIcon name="message" size={14} />{ui("Message")}</Button><Link className="order-open" to={`/orders/${order.id}`} aria-label={bangla ? `${order.number} খুলুন` : `Open ${order.number}`}><MiseIcon name="chevronRight" size={18} /></Link></footer></article>;
  }
  return <div className={`orders-page${id ? ' has-selection' : ''}${pasteEnabled?' has-paste':''}`} aria-busy={!data}><div className="orders-queue-heading"><header className="app-page-heading"><div><h1>{ui("Orders")}</h1>{dispatch&&<Link to="/orders">{ui("Shop stages")}</Link>}<p>{bangla ? `চলছে ${open.length}টি ·` : `${open.length} open ·`} {productLabel(businessPacks[setup.business.businessType]['biz/type'])} {ui("· this device")}</p></div>{pasteEnabled?<div className="order-heading-actions"><Link className="button button-primary" to="/orders/new"><MiseIcon name="plus" size={16} />{ui("New order")}</Link><Link className="button button-secondary" to="/orders/paste"><MiseIcon name="clipboard" size={16}/>{ui("Paste order")}</Link></div>:<Link className="button button-primary" to="/orders/new"><MiseIcon name="plus" size={16} />{ui("New order")}</Link>}</header><div className="order-view-tabs" role="group" aria-label={ui("Order views")}>{([{id:'live',label:ui("Live queue")},{id:'scheduled',label:bangla ? `নির্ধারিত · ${scheduled.length}` : `Scheduled · ${scheduled.length}`},{id:'history',label:ui("History")}] as {id:View;label:string}[]).map(item => <button type="button" key={item.id} aria-pressed={view === item.id} className={view === item.id ? 'selected' : ''} onClick={() => {setView(item.id);setStatus('all');}}>{item.label}</button>)}<Button kind="ghost" onClick={() => {setMinutes(String(setup.outlet.orderWarningMinutes || 15));setWarning(true);}}><MiseIcon name="clock" size={16} /><span className="order-warning-label">{ui("Warning time")}</span></Button></div>
    {coverage?<QueueCoverage setup={setup}/>:null}
    {setup.business.businessType !== 'corner_shop' ? <p className="order-desk"><MiseIcon name="eye" size={14} />{setup.owner.name} {ui("on the desk · statuses recorded on this device")}</p> : null}
    <div className="order-filters" role="group" aria-label={ui("Order status filters")}><button type="button" className={`chip${status === 'all' ? ' selected' : ''}`} aria-pressed={status === 'all'} onClick={() => setStatus('all')}>{ui("All")} {searched.length}</button>{setup.business.businessType === 'corner_shop' || searched.some(order => order.total === null) ? <button type="button" className={`chip${status === 'to-price' ? ' selected' : ''}`} aria-pressed={status === 'to-price'} onClick={() => setStatus('to-price')}>{ui("To price")} {searched.filter(order => order.total === null).length}</button> : null}{statuses.map(value => <button type="button" key={value} className={`chip${status === value ? ' selected' : ''}`} aria-pressed={status === value} onClick={() => setStatus(value)}>{productLabel(orderStatusLabels[value])} {searched.filter(order => order.status === value).length}</button>)}</div>
    <label className="order-input-icon order-queue-search"><MiseIcon name="search" size={16} /><span className="sr-only">{ui("Search orders")}</span><input type="search" placeholder={ui("Search order, name or phone")} value={query} onChange={event => setQuery(event.target.value)} /></label></div>
    <div className="orders-workspace"><div className="order-board">{[0,1,2,3].map(index => {const group = visible.filter(order => orderColumn(order) === index);return <section className="order-column" key={index}><header><h2>{view === 'history' ? index === 3 ? ui("Finished orders") : columns[index] : columns[index]}</h2><span>{group.length}</span></header>{group.map(card)}</section>;})}{data && !visible.length ? <Card className="order-empty"><h2>{query ? ui("No matching orders") : view === 'history' ? ui("No finished orders yet") : view === 'scheduled' ? ui("Nothing scheduled") : ui("No orders here yet")}</h2><p>{query ? ui("Try a name, phone number, order number or item.") : ui("Record a call or walk-in with New order.")}</p></Card> : null}</div><aside className="order-detail-panel">{selected ? <OrderDetail key={selected.id} order={selected} setup={setup} panel /> : <Card className="order-empty"><p>{ui("Select an order to see its details.")}</p></Card>}</aside></div>
    {error ? <p className="form-error" role="alert">{error}</p> : null}<p className="order-write-status" role="status">{message}</p>
    <Modal open={warning} variant="sheet" title={ui("Waiting order warning")} closeLabel={ui("Close")} onClose={() => {if (!busy.current) setWarning(false);}}><form className="khata-form" onSubmit={event => {event.preventDefault();void write(() => db.saveOrderWarning(Number(minutes)),ui("Warning time saved."),() => setWarning(false));}}><label>{ui("Highlight after (minutes)")}<input required type="number" min="1" max="1440" value={minutes} onChange={event => setMinutes(event.target.value)} /></label><p>{ui("Waiting orders show a coloured left bar after this time. Future scheduled orders wait until they are due.")}</p>{error ? <p role="alert" className="form-error">{error}</p> : null}<Button type="submit" disabled={saving}>{ui("Save warning time")}</Button></form></Modal>
    <Modal open={Boolean(contact)} variant="sheet" title={ui("Share order / price")} closeLabel={ui("Close")} onClose={() => setContact(null)}>{contact ? <OrderHandoff key={contact.id} order={contact} setup={setup} onDone={() => {setContact(null);setMessage(ui("Contact recorded."));}} /> : null}</Modal>
  </div>;
}
