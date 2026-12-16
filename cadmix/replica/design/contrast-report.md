# コントラスト確認の結果（2026-12-15）

## tokens.json（画面＋黒い作図領域）
```
  AAA   17.63:1  text                     on bg                   
  AAA   16.16:1  text                     on surface              
  AAA   14.75:1  text                     on surface-2            
  AA     6.79:1  text-muted               on bg                   
  AA     6.22:1  text-muted               on surface              
  AA     5.67:1  text-muted               on surface-2            
  AA     6.40:1  on-accent                on accent               
  AA     6.40:1  accent                   on bg                   
  AA     5.86:1  accent                   on surface              
  AA     5.43:1  accent                   on accent-weak          
  AAA   14.98:1  text                     on accent-weak          
  AA     6.57:1  danger                   on bg                   
  AA     5.75:1  danger                   on danger-weak          
  AA     6.57:1  on-accent                on danger               
  AA     5.87:1  success                  on bg                   
  AA     5.17:1  success                  on success-weak         
  AA     6.33:1  warning                  on bg                   
  AA     5.74:1  warning                  on warning-weak         
  PASS   3.84:1  border-input             on bg                   ui
  PASS   3.52:1  border-input             on surface              ui
  PASS   6.40:1  accent                   on bg                   ui
  PASS  13.62:1  canvas-line              on canvas-bg            ui
  PASS   5.44:1  canvas-underlay          on canvas-bg            ui
  PASS  11.70:1  canvas-select            on canvas-bg            ui
  PASS   9.58:1  canvas-snap              on canvas-bg            ui
  PASS   7.95:1  canvas-preview           on canvas-bg            ui
  PASS   6.05:1  canvas-error             on canvas-bg            ui
  PASS   6.73:1  canvas-sys-supply        on canvas-bg            ui
  PASS   6.69:1  canvas-sys-hot           on canvas-bg            ui
  PASS   8.00:1  canvas-sys-drain         on canvas-bg            ui
  PASS   7.08:1  canvas-sys-vent          on canvas-bg            ui
  PASS   9.49:1  canvas-sys-rain          on canvas-bg            ui
  AAA   13.62:1  canvas-line              on canvas-bg            
  AAA   11.70:1  canvas-select            on canvas-bg            

  34 pairs, 0 failing AA
```

## tokens-canvas-light.json（白い作図領域）
```
  PASS  16.90:1  canvas-line              on canvas-bg            ui
  PASS   4.06:1  canvas-underlay          on canvas-bg            ui
  PASS   4.67:1  canvas-select            on canvas-bg            ui
  PASS   5.39:1  canvas-snap              on canvas-bg            ui
  PASS   5.81:1  canvas-preview           on canvas-bg            ui
  PASS   5.94:1  canvas-error             on canvas-bg            ui
  PASS   5.54:1  canvas-sys-supply        on canvas-bg            ui
  PASS   5.62:1  canvas-sys-hot           on canvas-bg            ui
  PASS   5.93:1  canvas-sys-drain         on canvas-bg            ui
  PASS   6.07:1  canvas-sys-vent          on canvas-bg            ui
  PASS   5.19:1  canvas-sys-rain          on canvas-bg            ui
  AAA   16.90:1  canvas-line              on canvas-bg            
  AA     4.67:1  canvas-select            on canvas-bg            

  13 pairs, 0 failing AA
```
