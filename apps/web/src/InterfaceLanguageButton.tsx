import './interface-language.css';
import { useState } from 'react';
import { bangla, changeLanguage, languagePreview } from './interface-language';

export function InterfaceLanguageButton({
  disabled = false,
}: {
  disabled?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (!languagePreview) return null;
  return (
    <div className="language-switch">
      <button
        type="button"
        lang={bangla ? 'en' : 'bn'}
        disabled={disabled}
        onClick={() => setFailed(!changeLanguage(bangla ? 'en' : 'bn'))}
      >
        {bangla ? 'Use English' : 'বাংলায় দেখুন'}
      </button>
      {failed && (
        <p role="alert">
          {bangla
            ? 'ভাষা সংরক্ষণ করা যায়নি। ব্রাউজারের স্টোরেজ পরীক্ষা করুন।'
            : 'Could not save the language. Check browser storage.'}
        </p>
      )}
    </div>
  );
}
