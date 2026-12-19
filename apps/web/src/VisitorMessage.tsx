import { useState } from 'react';

// A public link can open on another person's shop device. Never consult the
// shop preference or persist information about the person opening the link.
export function visitorLanguage(): 'bn' | 'en' {
  return /^bn(?:-|$)/i.test(navigator.language) ? 'bn' : 'en';
}

const copy = {
  staff: ['Opening your shift…', 'আপনার শিফট খোলা হচ্ছে…'],
  customer: ['Opening your link…', 'আপনার লিংক খোলা হচ্ছে…'],
  khata: ['Opening your khata…', 'আপনার খাতা খোলা হচ্ছে…'],
  invalidStaff: [
    'This staff link is unavailable.',
    'কর্মীর এই লিংকটি এখন খোলা যাচ্ছে না।',
  ],
  invalidCustomer: [
    'This customer link is unavailable.',
    'ক্রেতার এই লিংকটি এখন খোলা যাচ্ছে না।',
  ],
};

export function VisitorMessage({
  kind,
  incomplete = false,
}: {
  kind: keyof typeof copy;
  incomplete?: boolean;
}) {
  const [language, choose] = useState(visitorLanguage);
  const bn = language === 'bn';
  const message = copy[kind][bn ? 1 : 0];
  if (kind !== 'invalidStaff' && kind !== 'invalidCustomer') {
    return (
      <main
        className={kind === 'staff' ? 'staff-public' : 'customer-view'}
        lang={language}
        aria-busy="true"
      >
        <p>{message}</p>
      </main>
    );
  }
  return (
    <main
      className={incomplete ? 'staff-public' : 'coming-soon'}
      lang={language}
    >
      <h1>{message}</h1>
      <p>
        {incomplete
          ? bn
            ? 'দোকান থেকে পাওয়া সর্বশেষ লিংকটি সম্পূর্ণ খুলুন।'
            : 'Open the complete current link from the shop.'
          : bn
            ? 'দোকানের কাছে নতুন সম্পূর্ণ লিংকটি চান।'
            : 'Ask the shop for a complete current link.'}
      </p>
      <button
        type="button"
        lang={bn ? 'en' : 'bn'}
        onClick={() => choose(bn ? 'en' : 'bn')}
      >
        {bn ? 'English' : 'বাংলা'}
      </button>
    </main>
  );
}
