import {ui} from './interface-language';
import { Button, Card, Chip, Eyebrow, Icon, Section, StatusWord } from '@mise/ui/primitives.tsx';

export function Gallery() {
  return <main className="coming-soon"><h1>{ui("Mise UI")}</h1><Section><Eyebrow>{ui("FOUNDATIONS")}</Eyebrow><div className="actions"><Button>{ui("Primary")} <Icon name="arrowRight" /></Button><Button kind="secondary">{ui("Secondary")}</Button><Button kind="ghost">{ui("Ghost")}</Button></div><Card><h2>{ui("Shared card")}</h2><p lang="bn">আপনার দোকান · ৳১,১২,৮৪০</p><div className="actions"><Chip>{ui("Outline")}</Chip><Chip selected>{ui("Selected")}</Chip></div><StatusWord tone="positive">{ui("Ready")}</StatusWord></Card></Section></main>;
}
