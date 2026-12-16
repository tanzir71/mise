import { createContext,useContext } from 'react';
export const PerformanceContext=createContext(false);
export const usePerformance=()=>useContext(PerformanceContext);
export const PlanningContext=createContext(false);
export const usePlanning=()=>useContext(PlanningContext);
export const ShopDispatchContext=createContext(false);
export const useShopDispatch=()=>useContext(ShopDispatchContext);
export const HandoffContext=createContext(false);
export const useHandoffs=()=>useContext(HandoffContext);
