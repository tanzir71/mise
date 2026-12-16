import { createContext,useContext } from 'react';
export const ShopDispatchContext=createContext(false);
export const useShopDispatch=()=>useContext(ShopDispatchContext);
export const HandoffContext=createContext(false);
export const useHandoffs=()=>useContext(HandoffContext);
