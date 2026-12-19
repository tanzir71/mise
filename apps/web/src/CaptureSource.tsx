import {ui} from './interface-language';
import {useImagePreview} from './useImagePreview';
import {Link} from 'react-router-dom';
import type {SavedImageReview} from './data/image-capture';
import backAsset from './assets/inbox/back.svg';
import bellAsset from './assets/inbox/bell.svg';
export type ImageMode='invoice'|'list'|'prescription'|'screenshot';
export function useImageUrl(blob?:Blob){return useImagePreview(blob).url;}
export function CaptureHeader({mode,title}:{mode:ImageMode;title?:string}){return <header className="capture-heading"><div><Link to={mode==='invoice'?'/stock':'/inbox'}><img src={backAsset} alt=""/>{mode==='invoice'?ui("Stock"):ui("Inbox")}</Link><Link to="/inbox" aria-label={ui("Open Inbox")}><img src={bellAsset} alt=""/></Link></div><h1>{title??(mode==='invoice'?ui("Snap invoice"):mode==='prescription'?ui("Read prescription"):mode==='list'?ui("Read a list"):ui("Read image"))}</h1></header>;}
export function CapturePhoto({review,blob,caption=ui("Original saved on this device")}:{review?:SavedImageReview;blob?:Blob;caption?:string}){const source=review?.image.blob??blob,{url,failed,onError}=useImagePreview(source);return <figure className="capture-photo">{failed?<span role="status">{ui("Image preview unavailable. You can enter the details by hand.")}</span>:url?<a href={url} target="_blank" rel="noreferrer" aria-label={ui("Open full original image")}><img key={url} decoding="async" onError={onError} src={url} alt={review?.image.name||ui("Selected original image")}/></a>:source?null:<span>{ui("Choose an image or use this device’s camera.")}</span>}<figcaption>{caption}</figcaption>{url&&review?<a className="capture-original-download" href={url} download={review.image.name}>{ui("Save original image")}</a>:null}</figure>;}
