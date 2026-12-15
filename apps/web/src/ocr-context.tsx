import {createContext,useContext} from 'react';
export const OcrContext=createContext(false);
export const useOcrEnabled=()=>useContext(OcrContext);
export const VisionContext=createContext(false);
export const useVisionEnabled=()=>useContext(VisionContext);
