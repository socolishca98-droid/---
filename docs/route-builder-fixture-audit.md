# A7: инвентаризация и частичное сравнение fixtures

> Исторические разделы ниже описывают прежние ревизии. При расхождении актуальна последняя секция «Актуализация» / «Уточнение».

**Не завершено:** прямые вызовы генераторов, materialize, некоторые service/UI наборы и сценарии, которых нет в архиве, не имеют сопоставленного старого конвейера. Это не таблица «все fixtures пройдены». Ни сеть, ни SQL, ни база не использовались.

Прослежено 928 вызовов `planVehicle`, 424 уникальных пар (файл, SHA-256 входа), из них 350 имеют обе версии. Инструмент логирует максимум `netCommittedRub` среди возвращённых variants без фиктивного нуля; «нет плана» и «не измерено» различны. Не все внутренние промежуточные планы измерялись. Вход включает orders, vehicle, settings, regions, now, URL/бюджет, exactLimit, requiredIds и текст synthetic fetch; **содержимое stateful store и `labourEnforce` не сериализуются**, так что одинаковый hash сам по себе не доказывает идентичность внешнего состояния или флагов; сопоставленные старые наборы не задают labour-enforce, а его включённые сценарии находятся среди несопоставленных. Даты в hash включены. Изменён только временный loader, не сам исходный код ядра. Уникальные идентификаторы ниже — полный SHA-256 во избежание коллизии усечённого представления.

Вызовы проводились из неизменённого `git archive 2f8e6ee` и ветки `8858e8d`, последовательно по тестовым процессам с запретом реальной сети. Если тест в архиве отсутствует или не дошёл до конвейера — «не измерено». Перепроверка: `A7_BASELINE=/путь/к/экспорту python3 tests/support/a7-compare-fixtures.py`, требует установленный offline loader, TypeScript и `npm ci --ignore-scripts`; никаких build/migration/DB не запускать. Скрипт пишет только в игнорируемые `artifacts/`.

| Набор                                            | SHA-256 входа                                                      |     Было, ₽ |    Стало, ₽ | Разница                                   |
| ------------------------------------------------ | ------------------------------------------------------------------ | ----------: | ----------: | ----------------------------------------- |
| `automatic-chain-acceptance.test.mjs`            | `03f54ac1f2f78800462adc3aa2df109606b7dca119af1ce24efc90873d1218b8` |      247328 |      247328 | без изменения                             |
| `automatic-chain-acceptance.test.mjs`            | `06fb2262595c6837b88da79da175cb32da4086471b103b9a373a69e7a2944082` |      220247 |      220247 | без изменения                             |
| `automatic-chain-acceptance.test.mjs`            | `1a91c2526bbeef09f1dc907fd8698e4e4bd0a2087fc5de3b7c1ba9b09497f9f7` |      220172 |      220172 | без изменения                             |
| `automatic-chain-acceptance.test.mjs`            | `2657e9f9a627ce08f9f44b9bf7589773ec8bc2df59eef0c596f87416506037e3` |      247328 |      247328 | без изменения                             |
| `automatic-chain-acceptance.test.mjs`            | `4b8fbef266ed981701df1e34854aa2c828fbe3e1f9334e801eac9eec725b44e6` |      171232 |      171232 | без изменения                             |
| `automatic-chain-acceptance.test.mjs`            | `533afa91e43161c64b9104266cdcc01f3565200deda6b9a9032c64c923fdd3ec` |      220098 |      220098 | без изменения                             |
| `automatic-chain-acceptance.test.mjs`            | `77623b4e864a9a6a49882e6b6a87b0a7110fd8174696dc7ed032b3a75be8219a` |      247328 |      247328 | без изменения                             |
| `automatic-chain-acceptance.test.mjs`            | `90a803e668d23a1bc8f85addafecbc93cf4b7e1e4f4f0aeb9c9f9979f7223422` |      220543 |      220543 | без изменения                             |
| `automatic-chain-acceptance.test.mjs`            | `9446e733d27b44e9d866ea647f3ec8244c98b9c2a0e8605d539c5250bd0a12d6` |      217328 |      217328 | без изменения                             |
| `automatic-chain-acceptance.test.mjs`            | `c73e9a681efd916fc4223f81407c8e7fdb3c52e8df183b2fed1b7baa6570d69a` |      220543 |      220543 | без изменения                             |
| `automatic-chain-acceptance.test.mjs`            | `ec9149f15df9ccd59fda9f25d87531be8266452c3aded1412ab798bcf1c36962` |      -27100 |      -27100 | без изменения                             |
| `automatic-chain-acceptance.test.mjs`            | `eea0b2aab84dd0cd9d75b26c0694ff91473e200a348defd39cce349308d2432e` |      220247 |      220247 | без изменения                             |
| `availability-abc-economic-paths-13b.test.mjs`   | `6a5337cf5d4d70f927c7c24eda08fae24dc18e21b225e1872cbbdf780edaba9c` | не измерено |      162450 | не сопоставлено                           |
| `availability-abc-economic-paths-13b.test.mjs`   | `6f70fe265aea314d81c1ad31807ec8a7de619f068e0afaa9efbbd3acc85a3b75` | не измерено |      261622 | не сопоставлено                           |
| `availability-abc-plan-13a.test.mjs`             | `5ebcdfbd329936b7d93d137116e5820c00eb7a26f3cc52dda21b51c10602c763` | не измерено |      261622 | не сопоставлено                           |
| `availability-isolated-load-matrix-13b.test.mjs` | `1e8c776d21e0fdd42a94a156da6cb097fa57e625d2bce0fa6d520db9a98969fc` | не измерено |       83259 | не сопоставлено                           |
| `availability-isolated-load-matrix-13b.test.mjs` | `6eede1795ccb80c64d54e308a8f91cc13a4e66d5a298e6af1f809477c673db21` | не измерено |       83259 | не сопоставлено                           |
| `availability-isolated-load-matrix-13b.test.mjs` | `a8b77dbde38a0df5777c2e92c19befc4271bd902265df3b11952adb885a6b2e4` | не измерено |   нет плана | не сопоставлено                           |
| `availability-isolated-load-matrix-13b.test.mjs` | `f35cd4cd1990c70170c819cf006758c07774d41a130d38977a889aa78aeb46c7` | не измерено |       83259 | не сопоставлено                           |
| `commercial-opportunities.test.mjs`              | `309d21a0fa7bfbaa732eed024fb6de94f1c9d171465bc190e7f7595ba041d6f3` | не измерено |      162450 | не сопоставлено                           |
| `commercial-opportunities.test.mjs`              | `384efc6df0b1197648edf4db5ba001a98bbb818c9cd21e5463b8469c422eaf35` | не измерено |      156726 | не сопоставлено                           |
| `commercial-opportunities.test.mjs`              | `570a8ef800b67f379dd9ac88211689a5478cca8294e2a965b41a46c7160609f3` | не измерено |      162450 | не сопоставлено                           |
| `commercial-opportunities.test.mjs`              | `5a509a59b1eb88353128bc6fe9eaae473fbf4b32a28b5ad426b2b03a4f0e2e83` | не измерено |      156726 | не сопоставлено                           |
| `commercial-opportunities.test.mjs`              | `7c521457b83a82069e7dc2127d2b9dc2ba3efa8f08ad9fe2de2a764c471b67ea` | не измерено |      156726 | не сопоставлено                           |
| `commercial-opportunities.test.mjs`              | `8b0dfa2ce643f315f548056f187f7060db586f4cebd04ff56fa447767557a7f9` | не измерено |       84700 | не сопоставлено                           |
| `commercial-opportunities.test.mjs`              | `919c141fe9a456ce0e11ce2efed9235b86017f04ef177ac649d66a16a0b07ed5` | не измерено |      162450 | не сопоставлено                           |
| `commercial-opportunities.test.mjs`              | `9b529f6ce11fe582e58b09ea2dfe8ecac5594e4ff5cdf2a642e0294f1121e5a1` | не измерено |      162450 | не сопоставлено                           |
| `discovery-abc-chain.test.mjs`                   | `1b95f876ad2e20b7acf5205d5072e23728fdafe29e912160ebf0549310612d69` | не измерено |      293714 | не сопоставлено                           |
| `discovery-abc-chain.test.mjs`                   | `2228227ed8a6f4751b3efddfdedc2ed1659b1ac69e2fc3b51ac6c80c7443d804` | не измерено |      162450 | не сопоставлено                           |
| `discovery-abc-chain.test.mjs`                   | `3e3f4dfb8d7b46f24b75b853d92d118810537fe1897f1a40658e1dfd3311c40b` | не измерено |      264151 | не сопоставлено                           |
| `discovery-abc-chain.test.mjs`                   | `46b7f9220b1793f1b5af4034896957780adbb4c1f3442d23b4beeff2d92cf620` | не измерено |      162450 | не сопоставлено                           |
| `discovery-abc-chain.test.mjs`                   | `5c4bed7d5136d78dc8ce0f51c03c80cf2d09157240b336c13a6a40e6b1b7c06e` | не измерено |      261622 | не сопоставлено                           |
| `discovery-abc-chain.test.mjs`                   | `6a6bc39e7a4dc0a12e75a44baa831a7966aff8f4b962908907af32b9fe52b5a2` | не измерено |      264151 | не сопоставлено                           |
| `discovery-abc-chain.test.mjs`                   | `95947daffa0813eb14ee0e95e4aaaace8c49120fe9f14b78c09479531010ca4f` | не измерено |      301960 | не сопоставлено                           |
| `discovery-abc-chain.test.mjs`                   | `b5eb5a45eaba317f81066539bc5ea2748b5fd04d4431e86e01c98e337a07a686` | не измерено |      162450 | не сопоставлено                           |
| `discovery-abc-chain.test.mjs`                   | `c760302b5b5f3b887637a10f45ca58ac01492b85d63891cc5e7046e38f1e6317` | не измерено |      162450 | не сопоставлено                           |
| `discovery-abc-chain.test.mjs`                   | `e1a99f1b1436fc5ccee1c20fb9f236cf820b17d5dd786639368de42c31b80446` | не измерено |      206205 | не сопоставлено                           |
| `preliminary-service-chain.test.mjs`             | `100bbec292a578324ebfc50477428adb3a1041aadccd9da4bc53ea769266b9e3` | не измерено |       83259 | не сопоставлено                           |
| `preliminary-service-chain.test.mjs`             | `2d2f3a248902ba53b19ab27cd5690e2235d8baaa87f8781e8894fbe87aee8aee` | не измерено |       83259 | не сопоставлено                           |
| `preliminary-service-chain.test.mjs`             | `4ba1bb42879f1841a16b9dd3ba4f53332b34824675661739f26dbc63b284a0b7` | не измерено |      160508 | не сопоставлено                           |
| `preliminary-service-chain.test.mjs`             | `54bc40eafbe2c8c4418cb63a5d39fcd3c53b83aecd218dc06d06071767ee9ca0` | не измерено |       83259 | не сопоставлено                           |
| `preliminary-service-chain.test.mjs`             | `673b09ffdbdcf1e47415d969e4b6f6250f541245d023a791f73773ce66f03d4d` | не измерено |      156782 | не сопоставлено                           |
| `preliminary-service-chain.test.mjs`             | `7d3a2fcd46b2d22762b1ad5b9e8cd5be3f1be7427b1c0efdf6198c7dab6ba7a0` | не измерено |      261622 | не сопоставлено                           |
| `preliminary-service-chain.test.mjs`             | `ddae0b6bac26d354b9ceadc0523be0ca992ca50d66e2b0e5a186b74294b0690d` | не измерено |       84700 | не сопоставлено                           |
| `preliminary-service-chain.test.mjs`             | `e8c35413668c293c8b731dc02549d5edf9cbb0995c29436ee677ede03a483048` | не измерено |   нет плана | не сопоставлено                           |
| `preliminary-service-chain.test.mjs`             | `f0efc73b1f01a0ed36d959c22270bf9e7c6670e60f9dacbb7bf6c89b65d1ef0f` | не измерено |      257964 | не сопоставлено                           |
| `preliminary-working-path.test.mjs`              | `6f70fe265aea314d81c1ad31807ec8a7de619f068e0afaa9efbbd3acc85a3b75` | не измерено |      261622 | не сопоставлено                           |
| `preliminary-working-path.test.mjs`              | `beeba279e458cd94e695db27a5cd5d6b04ea08f8c040366a9a3e5e6241595702` | не измерено |      261622 | не сопоставлено                           |
| `routing-adapter.test.mjs`                       | `4fcaec35981f15b326c8c14dd8788cdd943d46fe21569949c79dbfdf136b14d3` | не измерено |      242433 | не сопоставлено                           |
| `routing-adapter.test.mjs`                       | `53d805b69e3bb18706af70ce4f106571b452a5df6985a1443c93277ee5eb7f7f` |      285690 | не измерено | не сопоставлено                           |
| `routing-adapter.test.mjs`                       | `8c5cd4307f93b02919b873306e17fc86122f5ac46876c4e46898a8f8215cc02e` |       77542 | не измерено | не сопоставлено                           |
| `routing-adapter.test.mjs`                       | `9091139e9a7a2d6c94c22d894aea775567ccb3031390b1b91baf669a1ca094f2` | не измерено |       77542 | не сопоставлено                           |
| `routing-adapter.test.mjs`                       | `9976b07e05827c7c3f4c7214a0bebe9ceb3ce6b4f264fdf2a83631f27aa84507` | не измерено |      285690 | не сопоставлено                           |
| `routing-adapter.test.mjs`                       | `b3b36d9f96adf9865d36c5e8e942b742d0b47e244b1815e90651c26c82ed6302` |      242433 | не измерено | не сопоставлено                           |
| `routing-consolidated.test.mjs`                  | `00081cc5c7be10674359094bafb8777f8a6c1d4dca01eda0e232fe1074a89078` |      154724 |      154724 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `0137b405d138391e862121592a78a7c61f6dbb542495de61121efbcee8655131` |      193248 |      193248 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `02d46026290fcecfaa9c800f7b83fe27f0d68f8a791a67782df349d82f69586f` |      157890 |      157890 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `08a1bbe0579d68a468fbf61133fc60749570bd767aa5b570cafaa9ce1870e8d5` |      174352 |      174352 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `13f2e37eca113e7866d616c288687b8d20851b71af3128226c36c509796857b0` |      112625 |      112625 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `22e222223cf5bf502a98c7de1ec43e14c6c6aebc75432329f3a4a487ec13adde` |      184964 |      184964 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `2556805ca2f24cafa807edb58a1f8ae244b770a9b5e1b4b42b1cf555b3007000` |      103293 |      103293 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `32857a8a9b87b82b146022301ecbb8307f8e7e9e958396f815e5b2b813143a3a` |      149602 |      149602 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `384937f2ee57c42f0392525f38d5dbcf96b54a05122a1c3a196a2ffefea24458` |      103293 |      103293 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `3b2158012a2a4b781efa79d87004f469c4757f909bf9126b590bbd5b4e043b5f` |      120509 |      120509 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `4623c34af6bf464cb41bbfbad0d42709b244361ae220e2968fa20588d1c69bb4` |      124558 |      124558 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `49567831a286bca6d444fd454afeef6373fe25f7b1d17dd8ac6f849e6a0a4355` |       14170 |       14170 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `4f7fe37e3a4196f355c643977a553a7960a3a1e35f1defea2ea70707370f687e` |      115058 |      115058 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `51c063e4a19b5e03613a5af4e9720b229c052c94e7b8093c2690a89c636ed014` |      134263 |      134263 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `5361adae45e450c513aad07a90d833ff5d4a4bb0392173e71983d09185d6ea57` |      -13043 |      -13043 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `60c5689455d852a6b42e7b59494a2c658b588a452649c122992da6f7f94a03c2` |      162883 |      162883 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `6505affba54cec3b4535a6d1cc78122b84d2354199b36f3ca89c30555f848ec5` |      103817 |      103817 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `6d7f330cb912828042254b7cb834079108a7c609caba16cd62488177b8dcc10b` |      166465 |      166465 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `7a820ea717f3844d59cded6cb152c27f5f7f684d856dccbc8d2d5bc31090393c` |       55746 |       55746 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `7d956704bc80cd5db3fa7add67f209997cdd594d942f3d6acecc1697f88578ba` |       59462 |       59462 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `82000c407b030dccc5fb2da00fd06507ca751a10b496b5829de76f6877ead166` |      129389 |      129389 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `8291bd3b1d4c91e1b69b4c56129cb68960cede860f4dd1137d25a327f58e6a1a` |      100316 |      100316 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `82db23deae40fae0c1c25e90f9af2905a1c31be07fdb6f7aaeebbca221220cec` |      160111 |      160111 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `9786e434491cc64ec5ed6e3103c994bfaba4bbb021ad8cd234486f78b6a15e95` |      125383 |      125383 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `9c6a8ecf27430d29601b7f6a23b58b5a04f3dc5d6a2190f63b6efc6cb9f9492d` |        6407 |        6407 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `9f171ec039a71523425892c0c588547d4daccfc4f1a1ee0ac89c28b2f3493ca7` |      202128 |      202128 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `a322bda94a4957ab27bd6437b22f2a5009790419708d4a0b1b67b537abb39213` |      138979 |      138979 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `a8c1f26648928c5afe1f28dc08d9d2b846d16e3a842cd3d0bc64e01d4fcf41fe` |      -29964 |      -29964 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `aa2f2b5fe4911d8951fe81ac8e3b81812a57c6fa9ecfb448f61dbc5e9e6cc3af` |      165472 |      165472 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `b5e3123ab4a9334b1dee6c411b7fd13e6f46210cc07848602f7c0738192f66f6` |       90274 |       90274 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `b73ad46ceaf5ea48a46358ffff52f9a56d5b3277f00fad23de58bbad1aebd0ac` |      183395 |      183395 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `be0510ca6013bf328952a094009d941ae690cf7b177a922946996c34a5e52ae2` |      167699 |      167699 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `c161e3ccfb99d02990fef42bac0aa491b878d13210d3cd48265ca2d2675a95a4` |       73383 |       73383 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `c2d3e8f0e0ccefc9453ad699cb7b9e8eed8b060cf7009223f1502d5cbc4e37f3` |      -47978 |      -47978 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `c46d5a048f74e7187d1245d436f40565aaa71fe7ad8157d84b943df56fe04e59` |       64537 |       64537 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `c5a2532a904bea352b0b55f310483dd91b77d87e2327f87d0a766b2f7ce99b34` |      153076 |      153076 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `c6b8e8800cd1133aa212c2a8d004bbd73fa72197ad7185e945c7c3436231f18a` |       93135 |       93135 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `c6bae60bc3222dc496a0dc0bac294c39a043770ee44575dd5da3a2005a1688c4` |       85875 |       85875 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `cabeb2e0ee79460895364862b2cb511d28445098f43c6b17f1ce6e03835dfb42` |       91125 |       91125 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `cad2b0b741399723c840430dde845e3b25008cb7920c74e4699a55b632d4a664` |      137158 |      137158 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `db67389ca5c617a4dc8bfb2c4bb3f4caa76a799902a83d056e3cb4c639d36176` |       86439 |       86439 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `e4c35560d68da5f5c065d00fb16fae4151e1158f92726f67cce715f828edd4b6` |      103326 |      103326 | без изменения                             |
| `routing-consolidated.test.mjs`                  | `ee94761e61e2f28506e1c29d1a799b0f4b43a927e323161c447d3782342d14a6` |       51047 |       51047 | без изменения                             |
| `routing-core.test.mjs`                          | `04a427b0fe3ea79f765897b27a0f037b431455a739dc278e9712ef63eb4a89ad` |      257032 |      257032 | без изменения                             |
| `routing-core.test.mjs`                          | `059d6884423b3b773d1d59f51eccabe2855a37bae0241afc3b968ab24790ac43` |      131922 |      131922 | без изменения                             |
| `routing-core.test.mjs`                          | `08ca4dad9fcdbb561cc1889703180cc9ed1fca0de3d3b0132aa333c168062c42` |   нет плана |   нет плана | без изменения                             |
| `routing-core.test.mjs`                          | `0f11b53369dc0279de09e68d490a54cb54af1d12ec0fab7a650de041d28d17ca` |      132140 |      132140 | без изменения                             |
| `routing-core.test.mjs`                          | `109a7f3c89e3a8496ba4f44574455b44ec0c9b532768b3d75c8b3e50e006a39c` |       52073 |       52073 | без изменения                             |
| `routing-core.test.mjs`                          | `1d7659406172f8c5e64d059c95077b9ef4c1ba7e11e1b6b7bb2dbdbaa08e2b84` |       68636 |       68636 | без изменения                             |
| `routing-core.test.mjs`                          | `1d854921501c6eff13b70627ddb62c68df0796559e27b5e2d2ba2f1da25a62c7` |       57705 |       57705 | без изменения                             |
| `routing-core.test.mjs`                          | `1d8f724a06b1aed7cdd20421a90bbc452226736ffb5eb2315c63c753e23ad9a0` |      217943 |      217943 | без изменения                             |
| `routing-core.test.mjs`                          | `1dafcb6fdfbb94f6987b1ae31238665e94edb5607aa03d8b92600398c7b8a99b` |      103005 |      103005 | без изменения                             |
| `routing-core.test.mjs`                          | `1dfee32b4a9c0a796f9606e08d7a7039b5b8848523e7936114543c3ea9e9ea90` |       84876 |       84876 | без изменения                             |
| `routing-core.test.mjs`                          | `2590830e7257d9f7b307448b3e31f7ac5f270b8d56bcb47963d6e5da85a45a7a` |   нет плана |   нет плана | без изменения                             |
| `routing-core.test.mjs`                          | `259c02e577e8a6a772c7a5c4b03eef01f2ddbbc6fee2d26290458f4db7d3cf78` |       79710 |       79710 | без изменения                             |
| `routing-core.test.mjs`                          | `31663aee8efc415cab02d51172304ab47e4bc7894e43ea4f301f877422554fd7` |   нет плана |   нет плана | без изменения                             |
| `routing-core.test.mjs`                          | `339ccb29fc62332e39d450ba475d6b914e4692e0d817ac63abbae81fb1707987` |       27146 |       27146 | без изменения                             |
| `routing-core.test.mjs`                          | `355e78f5b047b2028c80096c649c85f2717940020bce9e4648b7f43929e03798` |      215806 |      215806 | без изменения                             |
| `routing-core.test.mjs`                          | `3864288ae5ddd701740efa5b21cc6e08414a8ff6a84d4eae798cdcf8056c0077` |       25271 |       25271 | без изменения                             |
| `routing-core.test.mjs`                          | `395ba6c25e7b98cf678a5aae2a1f4e976e98aea47687f0152da27e9d8b0aad72` |      116313 |      116313 | без изменения                             |
| `routing-core.test.mjs`                          | `3b814a8736de46270d1576119ac29cac23e3c273bc8abfd4288385f9e41620ac` |      104322 |      104322 | без изменения                             |
| `routing-core.test.mjs`                          | `3bc7837d230903e4864bc5836abeaaba226033992a1952bb945c41852085f3ca` |      126466 |      126466 | без изменения                             |
| `routing-core.test.mjs`                          | `40b76e97ef3a6efc65e00d95602e2ed488a05506c18dd015281497b984bd51bb` |       62583 |       62583 | без изменения                             |
| `routing-core.test.mjs`                          | `42979f8762830ac79e201ca75935c3c01bf7efb6390fc9c670bb8c8efd0460fc` |        9978 |        9978 | без изменения                             |
| `routing-core.test.mjs`                          | `4a39ab8f09c1b3c039edb5971acc74c640b673f56e260b256c7d22324e1220e8` |      257032 |      257032 | без изменения                             |
| `routing-core.test.mjs`                          | `4c490f471c346c657c83f088fa2074cb4a5377c7414c796cb8dee4c57dab48ab` |        7504 |        7504 | без изменения                             |
| `routing-core.test.mjs`                          | `4c4bf9b4dcfb7f7c52ae36c3b30079d2c00d1ff0b8a63d52cdf924acce88254c` |       94273 |       94273 | без изменения                             |
| `routing-core.test.mjs`                          | `4fd535c6554747c0aa006aa8856bbbef623ce669d91ab63bfe3eba71eb501e8c` |      103976 |      103976 | без изменения                             |
| `routing-core.test.mjs`                          | `5100d57eb103077d012978c4c5f27a029939305ab2f161d7ba65e578aba1e608` |       75020 |       75020 | без изменения                             |
| `routing-core.test.mjs`                          | `52a38b9ba059ec77f301203f0fba880a32a39638fb101c316f9a4a7cf3c82ffe` |      203142 |      203142 | без изменения                             |
| `routing-core.test.mjs`                          | `52d9d8fccd52a2f753adbedd4f18117698c412bd77785d639fdf0adc17959377` |       27146 |       27146 | без изменения                             |
| `routing-core.test.mjs`                          | `546177df10195a70ff9633eb29f88256d3034f5af644117711bd1ffb79a8e7bb` |       79976 |       79976 | без изменения                             |
| `routing-core.test.mjs`                          | `59c6e30365c80bff43335148bab39c365442ccb821bf996b69c8675cd6c11e1b` |      147283 |      147283 | без изменения                             |
| `routing-core.test.mjs`                          | `5a4d9c08eec14844377c195d475636a1d4ec94df720043706dd183e6ac8d99ca` |       69073 |       69073 | без изменения                             |
| `routing-core.test.mjs`                          | `5a9f1e927767ffc9ede7c39404abd542fa550bc187f70a552d807f4fd15b4a32` |       25440 |       25440 | без изменения                             |
| `routing-core.test.mjs`                          | `5c93f5a095cfc0472d373d7f8ccf79ae9163d6e96cadbb397dd709195ce394db` |       79923 |       79923 | без изменения                             |
| `routing-core.test.mjs`                          | `6278d2786fc3f32c0b086af45a6f1fe3e3aadc471b17592960f0e757ff1de366` |       79540 |       79540 | без изменения                             |
| `routing-core.test.mjs`                          | `69531cca6fc7c8d793bf75dfa5becf76df595661fd4c5f3db2b526f915b8df5c` |        9978 |        9978 | без изменения                             |
| `routing-core.test.mjs`                          | `71abb933a5953396745ee876242d301a77f45ade1f50b3f41e9a2923ed1de269` |        9713 |        9713 | без изменения                             |
| `routing-core.test.mjs`                          | `71d8a489c7b8ff07d26e0d1d9cf1c509c522e8cedb14c25e987268a30569dde9` |       92626 |       92626 | без изменения                             |
| `routing-core.test.mjs`                          | `765f0fdd83415a5216dddaa182dceafd4d06424955970eb7cec850ec93705cb0` |       84876 |       84876 | без изменения                             |
| `routing-core.test.mjs`                          | `7daa6ad30e46a91dcc230276f29ecdd0b2bfb643cdbd5489ed852849b7536d77` |      103976 |      103976 | без изменения                             |
| `routing-core.test.mjs`                          | `869daf179206c5a98839c1c93b9d548db0c76c08451684e75e757e1e7b270b20` |     -112496 |     -112496 | без изменения                             |
| `routing-core.test.mjs`                          | `874bffccea51cbbe25f5dea7f3d080f8085cb5fd3e3d8227f7ec93ef39c51302` |      293217 |      369694 | изменение результата; причина не доказана |
| `routing-core.test.mjs`                          | `876ee39e4cc72359ed95e1da1fc9e297269012f8020a32fc54e7422ab0b678d6` |       67098 |       67098 | без изменения                             |
| `routing-core.test.mjs`                          | `88f8be1a3a38d2d13cee7ae921105198cf6db6925a002285881f804f8331b4e9` |      208703 |      208703 | без изменения                             |
| `routing-core.test.mjs`                          | `8c59e3ef21dcca8e70006a359e537e43c54c74f6cf4f82fe2e0c23cd95f5a2a0` |       86427 |       86427 | без изменения                             |
| `routing-core.test.mjs`                          | `8c5bab033e8a9b1d35753054cc7eb85fb8d685cb212ad9f918976083fca0ee2d` |       98121 |       98121 | без изменения                             |
| `routing-core.test.mjs`                          | `8fadd1565b19c5f2f9ff1d74b924d03326b8bc4c27f760e6f06823f60d98932f` |       50481 |       50481 | без изменения                             |
| `routing-core.test.mjs`                          | `926fad97ffc3b443a8084a646290c1f3d3d2f73a306126f55229e840e97e3f79` |      106466 |      106466 | без изменения                             |
| `routing-core.test.mjs`                          | `97fdf24850446864280515e8c5e79ec955a2ed7d7bcd9c398a7b7eed8b5dabcf` |      163980 |      163980 | без изменения                             |
| `routing-core.test.mjs`                          | `9b1bf2762d543e653bf2628185dacce63b9399ce0b2033214c21c7f4526bbfc0` |      -40186 |      -40186 | без изменения                             |
| `routing-core.test.mjs`                          | `9dbb85ad7a585d33cf3c6a55f1b35642254843f8745ffd7100dc42839a2e0d9f` |       84484 |       84484 | без изменения                             |
| `routing-core.test.mjs`                          | `9fbac2978e82fe10e0b21e84347f0b776e08e0b2b2bd435a21a22e740172be10` |   нет плана |   нет плана | без изменения                             |
| `routing-core.test.mjs`                          | `a7209fd24dcfa095bfe72639b18e40a2c28aa9d4c33f7ff915839b8b3ac0bebb` |        9713 |        9713 | без изменения                             |
| `routing-core.test.mjs`                          | `a80b8d31158430c7bffd44dc71327ac5719c6033852b2e1fae4ced73d676bd01` |      129713 |      129713 | без изменения                             |
| `routing-core.test.mjs`                          | `ab58a34355219584d6a10517a2f3207aeec9ee584692c0ed8d5f68822a5080fe` |       74521 |       74521 | без изменения                             |
| `routing-core.test.mjs`                          | `acc16fddcf9140eb606fe26c6a8c27886335eaf42ab4b2cd59dfe63da68dc857` |       94273 |       94273 | без изменения                             |
| `routing-core.test.mjs`                          | `afae7e7103e0670d5a8781c2eb3e13d9f613214b108fdd6018199ee50c72c9b7` |       52449 |       52449 | без изменения                             |
| `routing-core.test.mjs`                          | `b3b15e3e0aa2a317cf1a3e4cd3d64c8ce3adc833502b98ad34855e45181d3938` |       52073 |       52073 | без изменения                             |
| `routing-core.test.mjs`                          | `c333046df52d5d211b8546c81094ee66ee244ccf30bcd1dc2ba6c673a596a1e1` |        9713 |        9713 | без изменения                             |
| `routing-core.test.mjs`                          | `c374b70e227537df8814a4039a0b19b0887ec3181e534d72da1f49dad92b18dc` |      129677 |      129677 | без изменения                             |
| `routing-core.test.mjs`                          | `c3ebc2192db48c3e3613414a8436fd8ad38cab7b1bec719eef77c949c6cb4246` |      -59961 |      -59961 | без изменения                             |
| `routing-core.test.mjs`                          | `c43cc7d5489b143755031e14a4f9f18922eaec97ae2c8c178ab869bc83725a13` |      -84927 |      -84927 | без изменения                             |
| `routing-core.test.mjs`                          | `c4ca9ed69971b57d8db171f72baecd045c2aaa7767c1e6b7f860541f3129cbf0` |        9713 |        9713 | без изменения                             |
| `routing-core.test.mjs`                          | `cd0dad8635d906cc2cb6da8c9e0d5d0e6effab996dac0fe3652b43f78d486e93` |   нет плана |   нет плана | без изменения                             |
| `routing-core.test.mjs`                          | `cd3913fc7ea9cf5da596f54e1d6b945dc0c568b2e43b2e5cef34e84035784c88` |   нет плана |   нет плана | без изменения                             |
| `routing-core.test.mjs`                          | `cfbea8c1aa85605bf222cdac5a2867ec994f317b7c53eb9ebbebfb7d220df685` |       -5594 |       -5594 | без изменения                             |
| `routing-core.test.mjs`                          | `d57b048062d8aaec3363d1c47763b1b72d206c4f7873695656e771c2dbc2785b` |      150020 |      150020 | без изменения                             |
| `routing-core.test.mjs`                          | `e85ad295357cad0379e5f53a25f6a7c9c97c5e329a5235e4aa938690b86add0a` |       47154 |       47154 | без изменения                             |
| `routing-core.test.mjs`                          | `f8565dca5b35c7a72acfb50494407b063f29b3bb4a706a160656af8cd0b5a9d5` |   нет плана |   нет плана | без изменения                             |
| `routing-core.test.mjs`                          | `fbe3fc0bed9730b07bb30eb64d8294d46f0d59a69d3c3092c27b09c19d23fd89` |       74543 |       74543 | без изменения                             |
| `routing-large-pool-chain.test.mjs`              | `2164fd2c38451946290b1f19a82fda7ab0f05596c418288fdbde131633cd3e46` |      147577 |      147577 | без изменения                             |
| `routing-large-pool-chain.test.mjs`              | `261b2e3820410bc278d21209c68cd58002d78e8a54317b8b04e05c4013a16117` |      117830 |      117830 | без изменения                             |
| `routing-large-pool-chain.test.mjs`              | `4ac1ac79431898e636c5be1396e88905f35b77f7d57de6464df17f6d065f0b5e` |      256045 |      256045 | без изменения                             |
| `routing-large-pool-chain.test.mjs`              | `d6d813e81253b8be451a3a32f42677adb3b4a6c150e64fefac56b308cc92e15e` |      147577 |      147577 | без изменения                             |
| `routing-optimality.test.mjs`                    | `2f1d7ec3bea92de83c266b4a01e1427edc8c195ea93925247ff55cfaec2516e3` |       97404 |      187480 | изменение результата; причина не доказана |
| `routing-optimality.test.mjs`                    | `37642e11fb70a604df68ccfab9deab0339ab6c02f8c12a7d5e12bb76c9177f18` |       38646 |       38646 | без изменения                             |
| `routing-optimality.test.mjs`                    | `5a817e61308f8f26e33d790e0b8a8708bbecf26b51e76df5dffafcb260e37905` |      120509 |      120509 | без изменения                             |
| `routing-optimality.test.mjs`                    | `68123e8f1f6f61a67ae40d4b2e808931752e461afec9b5e708203245a6c07abb` |      154724 |      154724 | без изменения                             |
| `routing-optimality.test.mjs`                    | `687c7eac050ca050138b59682e6b72c185b3d9518a9705ed30300c2060484023` |      125383 |      125383 | без изменения                             |
| `routing-optimality.test.mjs`                    | `9ca555e440b7a1f01ebcb74c320fb5f1a98bcc15de9d8f5e66e2e4f8e2704997` |      184964 |      184964 | без изменения                             |
| `routing-optimality.test.mjs`                    | `a3a7fef32d30259b229d9965cdb5dcdbfcd092075a33621e22ba1f63ae7d6e3e` |      108696 |      108696 | без изменения                             |
| `routing-optimality.test.mjs`                    | `ba52110e230eaf793150681f9715d855d1d35294c4d924bc7c8a650c8aaececa` |      165472 |      165472 | без изменения                             |
| `routing-optimality.test.mjs`                    | `c1fc2701561fef653fd937f6444408921e0b84376db69b61952e1ea0d2b6d27d` |   нет плана |   нет плана | без изменения                             |
| `routing-optimality.test.mjs`                    | `d2c0895fa4c024189927b18fadd5fb6f879ab738e3796f8aa5d6f5df14a85e7c` |      149602 |      149602 | без изменения                             |
| `routing-optimality.test.mjs`                    | `dbbe06cf7c15d89b4978b74d056b935228fa45597101c47e8a24c95b2b8ce9c7` |      103817 |      103817 | без изменения                             |
| `routing-optimality.test.mjs`                    | `e20a8c2fc7c0b2d702b77df705cee66d2b13dfe34c370e6e7d6c2699bff5806e` |      193248 |      193248 | без изменения                             |
| `routing-pickup-gate.test.mjs`                   | `0bd2fda2caf14e27dcfa127fce40de33c1e2d37cf825a2332676ba3e4babf1af` | не измерено |       51047 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `0ebeba32d1a9712b1753080da9e30ca4e66c9d0cfe95d9613d0c779ef11f99ba` | не измерено |      100316 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `1347055680ab738a265e1be5cb072cac6d5bf0e45ae246f0ecd7452d8dafbd34` | не измерено |      103293 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `25fe6651a1832d34bf2cce790852bec24a2ec28773d3c4a82a5bbf285c23c7f6` | не измерено |       93135 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `320fa2b345dbb8265415e5ab3a1f78aabf495d2ef0b8a609e3ecf4747d6afb3f` | не измерено |      149602 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `33ce2c7fac29fb868a9fc6121444d3d67993f89a8ff7aa9363ec8a7f402c3af1` | не измерено |       55746 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `3de35e012e28999f44cad1855670e5fd7ec9da7e0d614074986ce35cadef9ebc` | не измерено |       64537 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `44dcdd52a46dd8ebf760bcfc224119b5997fab4b5a433c1800622d4ac2ed974b` | не измерено |      120509 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `4b54ae41d04a7ebb37acec9ff4a4864985a721da276e9da18b54b3deb75c0273` | не измерено |      124558 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `5226ed0b8428984b15a0f43e5581ab7310f9cd0d7f8cd5c2727ed09a9195e729` | не измерено |      103326 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `554dbde69484d09ddbf9ccea9f841e315fc6aca34a1ee4a4f629636c7b21bbb4` | не измерено |      103817 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `5d1ae068517ae2e654c18471e7be5d54c3bcb24ba63c85ccaf8499187f73e093` | не измерено |       14170 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `5eea0a1cbb24051c2a6e16a15f3d12e3b93c86dd66170590782280194a23deb7` | не измерено |       73383 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `69cf397ae0265ce000c51c125fc9741f2b9baa3a8d180664a75a2976a4b3b674` | не измерено |      162883 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `6c90aaab30f663d678a7dba6a2ec2cf14ccad4b94000c25746b72c2d34a2835f` | не измерено |      137158 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `7587a1f48f13734e254a443287e60a5cb477ccdef8649762026f4cd642c8e6de` | не измерено |       90274 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `7e84e18e1d4ed698eb9ddd882ceaee71fe3e2da6352580fdf74991b51bf07309` | не измерено |       91125 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `8e0b19780b159c2e71ca8dd8ec7e17532b3b5d1dd0c687dc01b9460801463927` | не измерено |       59462 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `9704c69624599581a3969cef3fca22ffe0180d0108567e9ac6413e00a1cb964a` | не измерено |      115058 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `b78f3af0449d5e2d3daf635e4cc411f01b506c587df7eb994f3efb988c0a7eca` | не измерено |       86439 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `b9774464a4f053a04ede7717286a3c7abc2a1ae3dd8571be7df4789029743fbf` | не измерено |      184964 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `bd881c6d4765afa9da51293c9ca22aeb6ae51cda9908ff4f19968dd29c1bdbe7` | не измерено |      167699 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `c5b778f7006b42a1d48791841a7792c912ac77011574649e0e18b912fd230b3a` | не измерено |      125383 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `c8e876bf9ed476580f6bd4b94361c7efbb2c16f301152d1dafff04d49f4eef33` | не измерено |       85875 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `d07029625264573ff10b5d3b5b5d9fb627dc5324259218fbb217c73890a3f370` | не измерено |      183395 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `d331d53884eb0e835c77164f973abd54b00c2986793323cdbc9c552e41b5802f` | не измерено |        6407 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `d5b4d5a5e451735e3cfa6d8f06d738a76b6f3e0381589a17a99cd5c9223c1496` | не измерено |      166465 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `deb159f303d48fbcf9f9a2a31489aea2e2a036c113b89fde0c90c1bec5f79ff9` | не измерено |      138979 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `e3869e317096126b952c47582ce198d54c0a37634a51c88fd000b290bfa87a94` | не измерено |      154724 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `e59f3aab893900cb2a2aa25e915b555edad196a1c2f17f1deae718b6ffa2b38d` | не измерено |      165472 | не сопоставлено                           |
| `routing-pickup-gate.test.mjs`                   | `e9cc6a8da11a855f0f9df81295fb7163c3ed0b25d4c9e042ba867bc6f056750b` | не измерено |      193248 | не сопоставлено                           |
| `routing-random.test.mjs`                        | `00aebed061630cc47548c8484f406b0d162ef774e9cf77f98ff48b902ca1c9a2` |      699938 |      699938 | без изменения                             |
| `routing-random.test.mjs`                        | `02383b4196de75ac3b04a5405806bfb911cc8d78c7bcbb95e150c23e357d731b` |      185553 |      185553 | без изменения                             |
| `routing-random.test.mjs`                        | `03d9e3e071dae7d7dd71f9b2d4dab2261f1cf5aebd0d5f7103716d5a3e8b63ea` |      439669 |      439669 | без изменения                             |
| `routing-random.test.mjs`                        | `05cadba6b742d93c480788aaef0538b88cfbe6b8d7128cf95349170ef12a1855` |      361689 |      361689 | без изменения                             |
| `routing-random.test.mjs`                        | `0b5f40982f4561f743e7ba77d330135f572ce4adb44f50bd625b4ad9ca30d84d` |      181048 |      181048 | без изменения                             |
| `routing-random.test.mjs`                        | `0dc27119a67d43ba3f09a77201f7dd386e3b2a9170962b6caa5faf4dd13225ba` |      557508 |      557508 | без изменения                             |
| `routing-random.test.mjs`                        | `0ed02c120c8d64f23f7ef2199eb2b7f473ffc1efb6e251c8cc9bd5054cb9f69e` |      446774 |      446774 | без изменения                             |
| `routing-random.test.mjs`                        | `0f06e58f1934732818393a30293b8e31683e310df2d9703df6eee06462143651` |      369654 |      369654 | без изменения                             |
| `routing-random.test.mjs`                        | `0ffe836d23ca56e8a5f52d81ad0d98420268f8d2363e6e0b8167f06cff618f9e` |      487975 |      487975 | без изменения                             |
| `routing-random.test.mjs`                        | `1030b9cf822b5531d6496f0764f98fbb017715d6b58b46b5519acb067b784e10` |      447970 |      447970 | без изменения                             |
| `routing-random.test.mjs`                        | `15dd3ea37d55aa3afb8ff5f4837f1bbb1242e01b234a5cf4b2c8eb579d71273a` |       54464 |       54464 | без изменения                             |
| `routing-random.test.mjs`                        | `17014f065045761e4383f53f3b8e182ab93ae351faba4a9fd8327a31603fb70e` |      483862 |      483862 | без изменения                             |
| `routing-random.test.mjs`                        | `180a0d1b4126906b72865d69b2a00504f2336fd59bb9ee091278a47451632528` |      428461 |      428461 | без изменения                             |
| `routing-random.test.mjs`                        | `1831f21bd24e67a64030ad52c8c96abf8528df66f79d4fa27d6261fb5e9b1cc0` |      738110 |      738110 | без изменения                             |
| `routing-random.test.mjs`                        | `190e9fdfee60f5e6913644013fb119afa2bef0e8afbdbe92a17acdd7b6789e77` |      156746 |      156746 | без изменения                             |
| `routing-random.test.mjs`                        | `19c344947b0a8f07b0d83da68c8d771c0f3a02d05d354aa2f1adf9610e1cd590` |      139405 |      139405 | без изменения                             |
| `routing-random.test.mjs`                        | `1a9c769f20791ec63e4ce5b1cd51d24cbdf2b96bc6cc03c373c9d8d64bf76496` |      713918 |      713918 | без изменения                             |
| `routing-random.test.mjs`                        | `1aecbdd2ddeac16c9055418f9a25e3b1b0230047f80ade20ba65538d0ec335d9` |      832212 |      832212 | без изменения                             |
| `routing-random.test.mjs`                        | `1b0733c5b9a230eeb415ca3843ee4ebb4ef27e372c12f600ef0eb0e599654f3e` |      622864 |      622864 | без изменения                             |
| `routing-random.test.mjs`                        | `1bbf45aac8f21f03a5a77975325da32ca968901ce5aea7a11c92a3d0a8409837` |      438834 |      438834 | без изменения                             |
| `routing-random.test.mjs`                        | `1d64f0e7bdec9fe6a8af2e80bcd1a5ec3f673dffab32f1b7de70e07b45fa6d10` |       80333 |       80333 | без изменения                             |
| `routing-random.test.mjs`                        | `1ee7027253b4fa6f1c9fb9ba73e8469600aac48d182b32d14d048c8460f0c139` |      250924 |      250924 | без изменения                             |
| `routing-random.test.mjs`                        | `1fad18835a8c927c4e2dbb43a3fede88f04957d9a6e88a2e579d5b805890c335` |      759031 |      759031 | без изменения                             |
| `routing-random.test.mjs`                        | `2124e6408682f8a7ec1266464cb03d7cc7d8e44862bad99741a2bd3e659081b2` |      316792 |      316792 | без изменения                             |
| `routing-random.test.mjs`                        | `230d8d228fcb63510a54832e3a0a2453dc8d9f8f27043f6320f3739923df4ad4` |      548296 |      548296 | без изменения                             |
| `routing-random.test.mjs`                        | `2539721133ecefe022320f8058eee75d3881890fe8890cd838d607fe713ba0e4` |      543041 |      543041 | без изменения                             |
| `routing-random.test.mjs`                        | `26616848ff4283fa6212010bfff55648bbdd39c47534663d2ba6cf59542b39f3` |      299399 |      299399 | без изменения                             |
| `routing-random.test.mjs`                        | `2663141d7b607d64709b57157d822988829d5a8eaabb9031476e56f174834c4b` |      384364 |      384364 | без изменения                             |
| `routing-random.test.mjs`                        | `2876b4641eebbcf24dbce088249c12db1bf1df2560dfddaa1d0b85ac7dfec9ee` |      102548 |      102548 | без изменения                             |
| `routing-random.test.mjs`                        | `2887dca5a058672df951537f926acefafafaaeda9e4db65625f0bc5e63e4ebb6` |     1120805 |     1120805 | без изменения                             |
| `routing-random.test.mjs`                        | `2ab81b2bf7be0517f5b294d5f1a966202d6e3530aac7636b0e1484607354995b` |      601698 |      601698 | без изменения                             |
| `routing-random.test.mjs`                        | `2bab593864752d76d865300df83bfdb460e79dd1d0928f3f31185c20d0388c7f` |      567356 |      567356 | без изменения                             |
| `routing-random.test.mjs`                        | `2c598131ce67102fa44dcc950629cfed02f2b8aaf67474b182cd78bcd437d2db` |      911326 |      911326 | без изменения                             |
| `routing-random.test.mjs`                        | `2fc7ae7cbdf079fb82383a3d372f3a10972a2bee02b51424391c61272ef20ae1` |      296417 |      296417 | без изменения                             |
| `routing-random.test.mjs`                        | `3077a26f27dc5477e3e39c1061eb88859d8a1c72fd530729ab88b6ad15f19606` |      299957 |      299957 | без изменения                             |
| `routing-random.test.mjs`                        | `3080283e6a0162684266fb5294040fcc83d21e7cad870921d4ee6405305777ee` |      295905 |      295905 | без изменения                             |
| `routing-random.test.mjs`                        | `30912460ad908630c2c21374ba66d8105030f4f0ef8513d3075b6ba3ce91d061` |      642036 |      642036 | без изменения                             |
| `routing-random.test.mjs`                        | `3137f72d7b6bf8e2a1171eaf5348761a8f40acddc8dc59eb7a4a566e9de4f5a7` |      552110 |      552110 | без изменения                             |
| `routing-random.test.mjs`                        | `335acd66d71077ad915ec189d06b0cb7663edd5213dbbf70f198593ee4fe164e` |      776730 |      776730 | без изменения                             |
| `routing-random.test.mjs`                        | `35970c9e7ee412f131db3445346f1d771ef40ce499a818fa31f95f452887e7de` |      183552 |      183552 | без изменения                             |
| `routing-random.test.mjs`                        | `37502bfc9cc8213bc0da6cd1089b78d46bfe33c69f6d8cfa09e64d101969dcfb` |       53562 |       53562 | без изменения                             |
| `routing-random.test.mjs`                        | `37f9b6fd474aa5ea2c6f244435d55e4ef840511342a987b60d30aa774f04b32e` |      430093 |      430093 | без изменения                             |
| `routing-random.test.mjs`                        | `393aa9d04d0ece5cef7f84827a1b0902a18bbf209349a2d3e80964de3891000a` |      413648 |      413648 | без изменения                             |
| `routing-random.test.mjs`                        | `3b22f7f3f1a7b261b4015d08cb46baa74db0c87aaba7bc0c3e141f8fd498a4d5` |      611503 |      611503 | без изменения                             |
| `routing-random.test.mjs`                        | `3d75d08ef97c8b995583031d3861ef1848938c7d1529695ec81c92d07e1b6461` |      102408 |      102408 | без изменения                             |
| `routing-random.test.mjs`                        | `3f4c80e51d7a6a75596f36d1657f8dfe9d018a59144a6eac320230ab931e6269` |      112316 |      112316 | без изменения                             |
| `routing-random.test.mjs`                        | `3f7c1b956da004331444dd15230a4fab8a7751a2cb36d0f01d4f771cf94702d5` |      727368 |      727368 | без изменения                             |
| `routing-random.test.mjs`                        | `43e7abc53f3f516e30fc4f309874e8b74bd1e1a86d11140d94df03b6feb4338a` |      578561 |      578561 | без изменения                             |
| `routing-random.test.mjs`                        | `45f9035277b6f181b9eafe52b5ca970910a860bfce4d13a942e6e6eac740c73c` |     1135534 |     1135534 | без изменения                             |
| `routing-random.test.mjs`                        | `47bc6a8c80bcec5f29228a2067d14712f2b68a89e6a28058bd45e51b067ac750` |      754099 |      754099 | без изменения                             |
| `routing-random.test.mjs`                        | `4a51fa72bc5d20d8ad7d1819386750ee94fb29ae7c0e448c2018fab6af1743c4` |      715309 |      715309 | без изменения                             |
| `routing-random.test.mjs`                        | `4afd9cf2bb7775cfe6d15f0549f321d7947a01c93a21e8505bd16409ba8f8fe6` |      468161 |      468161 | без изменения                             |
| `routing-random.test.mjs`                        | `4da4b866ce0c215c4c8c8663ba6638e764fb120654e0dce7ab68c9d3f41511c2` |      762528 |      762528 | без изменения                             |
| `routing-random.test.mjs`                        | `4e540ed18dc09d9944e7ac4c6f1e4e80834344438e3dd4f6e29e339e0ddf3f2f` |      730211 |      730211 | без изменения                             |
| `routing-random.test.mjs`                        | `513fbc72cb0189bc93de7d77ea5ab07031feb7d2e37fe1b03da2009c216a615d` |      827412 |      827412 | без изменения                             |
| `routing-random.test.mjs`                        | `55d4c578efee98b7da7f7e6cb91f55017e96ea6250aebdd75f9d893e263b4d10` |      289847 |      289847 | без изменения                             |
| `routing-random.test.mjs`                        | `55e58ba87c5787d52495b89db0e12826d76fd3379d5c6f01b0064cfb6e336a71` |      518083 |      518083 | без изменения                             |
| `routing-random.test.mjs`                        | `5990e836390e6c20a4580c52de326dba1996a9e2c897ccedb19f0bbba9665a3a` |      469014 |      469014 | без изменения                             |
| `routing-random.test.mjs`                        | `5a43b23e71f29ce7b864f1e5609dfe10d1a5f84cdb3b69b9386320c81dd372e8` |      442886 |      442886 | без изменения                             |
| `routing-random.test.mjs`                        | `5aae0e7e1dbb6fa71fee4cdbefb7157e01938f12888eb7ed3fa54054826c828b` |     1325573 |     1325573 | без изменения                             |
| `routing-random.test.mjs`                        | `5b14b332dc84b22c58cefeb5445c98f21daf4fd6ecd13b5ae88da5a11c3f2379` |      302617 |      302617 | без изменения                             |
| `routing-random.test.mjs`                        | `620113e382f524f40023957abd886d5907da6b4e234d389269933f6312c39082` |      117085 |      117085 | без изменения                             |
| `routing-random.test.mjs`                        | `63bde2554f5dffefd1f0a6ba7ea40051cacb9e07679a03b5a438f5a0e48fdcc2` |      907518 |      907518 | без изменения                             |
| `routing-random.test.mjs`                        | `63e5563495bcf9cf86a5aaf49c71072fa2770de57180c39ae0d71f6a5473d015` |      226420 |      226420 | без изменения                             |
| `routing-random.test.mjs`                        | `643243ed3062a74b902fb8ef8484be35cea6980eea3ff86bb5744789358d37b0` |      300247 |      300247 | без изменения                             |
| `routing-random.test.mjs`                        | `65638cce29042e1b41e340788f06b7f3df6db4fc433ab051472d80d5939457f4` |      174998 |      174998 | без изменения                             |
| `routing-random.test.mjs`                        | `6856e2a02f82abb446d008fc0c9d5b3c5bd54b3f6db0dd0b9f6d21a543715412` |      243035 |      243035 | без изменения                             |
| `routing-random.test.mjs`                        | `68ab8715597da116b46348d1aa9ab4fd56c625575950d16cbdbe62be97f86433` |      648034 |      648034 | без изменения                             |
| `routing-random.test.mjs`                        | `69368d859f45386e46b1c9a66cd06b3c264157b52a99c482d161e255d50aa2bf` |      370551 |      370551 | без изменения                             |
| `routing-random.test.mjs`                        | `697e458969bcaf77ba6d34a460d4fdc741237c2a9f14e734ae388bc3b89ffa38` |      828807 |      828807 | без изменения                             |
| `routing-random.test.mjs`                        | `6c2cd90703ef6197ac6dcce612a4954de36e37804b70d78a4035fa4ca8bb7b14` |      333157 |      333157 | без изменения                             |
| `routing-random.test.mjs`                        | `6cd62e0e5df57b0112c7bb4cf7215e699d3d50a759a41fa47e93b9bcefacc604` |      495230 |      495230 | без изменения                             |
| `routing-random.test.mjs`                        | `6d13853527667fcc83059b288cee45f2c66005fda014b5077d38d6a8b0af80ad` |      493740 |      493740 | без изменения                             |
| `routing-random.test.mjs`                        | `6f947e9b5c4027d16221797a1282582ea77dfc9749e910305c1f09e3edc477d9` |      840943 |      840943 | без изменения                             |
| `routing-random.test.mjs`                        | `701bfffba2d3225fe72d35244e108bc04a5ceb6cbf4ea1bef5de2427f5f954ab` |      606955 |      606955 | без изменения                             |
| `routing-random.test.mjs`                        | `707fbceb5820b4504bd2f06d48e047bb385de8f8dcf5a753ca838fd8d25bad70` |      839354 |      839354 | без изменения                             |
| `routing-random.test.mjs`                        | `7082d2d6c18b0b7f30fdd2bbe56b485e56da20176039bcc4db1708042f70d812` |      113885 |      113885 | без изменения                             |
| `routing-random.test.mjs`                        | `773eafd0e5a1c68eb234895cddc38ca1cc4cb14d43473cfd68f90f34ee0c6b66` |      484665 |      484665 | без изменения                             |
| `routing-random.test.mjs`                        | `795436a21866e8ef6377426d0ccf495986e7273d39e96f8be1391c25b6abbcb0` |      965899 |      965899 | без изменения                             |
| `routing-random.test.mjs`                        | `7a80e6fc2a1bef96c71c710a6b5eb81cf8e10a7e28cc35737bf360565c594150` |      -25184 |      -25184 | без изменения                             |
| `routing-random.test.mjs`                        | `7d6c70d0dcad10699e026849a05c9e1867d701a2ed0b83eed5049c305b736d03` |      357015 |      357015 | без изменения                             |
| `routing-random.test.mjs`                        | `7e35a5c835cbf444ced142d8ba3790d545647fd76e32ee019af7658e33952e22` |      723628 |      723628 | без изменения                             |
| `routing-random.test.mjs`                        | `821f50f8d44c544c0192efd420f5667bdb8e9b35a858284b35c14d4fc9f1eec7` |      291378 |      291378 | без изменения                             |
| `routing-random.test.mjs`                        | `8229e3379ae6370279a94345a7ede905087154403296681f6147c946c518c1ed` |      406143 |      406143 | без изменения                             |
| `routing-random.test.mjs`                        | `8288830cfa93bd3e3c71c3c0b404808d3a63c39a95027e8744349a925df55f73` |      790287 |      790287 | без изменения                             |
| `routing-random.test.mjs`                        | `84f6c2f004d64bbecee28374a36547a188f8b82557de593831e5bc601a88a6a5` |      239178 |      239178 | без изменения                             |
| `routing-random.test.mjs`                        | `86b8f754360a8b27a8d10628629532e7d4c3dd8db35c14048926622afede4fb2` |      462694 |      462694 | без изменения                             |
| `routing-random.test.mjs`                        | `892e6dd955919eb6b0149e891418b6b5e9681f17145088b909c025af94bf7e2f` |      369816 |      369816 | без изменения                             |
| `routing-random.test.mjs`                        | `8bafcb3757cd9c2b1523b7bbf2452080b9d0e601bb0993164c9acdb52d247ea5` |      304440 |      304440 | без изменения                             |
| `routing-random.test.mjs`                        | `8c5694be63abb3c0ca4ca0eb463643fc24a127ff52222f2b92e6089e52328683` |     1074586 |     1074586 | без изменения                             |
| `routing-random.test.mjs`                        | `8c8f657c1bbd39902d32bcb06153015a2f737b42ed90b6d2b2d0127bb1360f9d` |     1136461 |     1136461 | без изменения                             |
| `routing-random.test.mjs`                        | `8d999790cf5122159796aba7c91d3d1ae2f699614a4a7e3e00bc634da557f0c2` |      484469 |      484469 | без изменения                             |
| `routing-random.test.mjs`                        | `8f4c5a5b66141706f9d2067832dbab47a4b6bb72a90eb1477d56217b6197ed90` |      748230 |      748230 | без изменения                             |
| `routing-random.test.mjs`                        | `8f8965876fbbbe778f32cfab4627a236f37a05782c256cf94f01df1ac1b3ada2` |      814633 |      814633 | без изменения                             |
| `routing-random.test.mjs`                        | `9296fbe960f2d64b9cdf40550906fbe4d181a3b847cad760ea72ae65e32f5896` |      249024 |      249024 | без изменения                             |
| `routing-random.test.mjs`                        | `93058ca78f63d3da7cb7443ee4219b7e0ef4f9845bffc8472a1b86d82db68596` |      708970 |      708970 | без изменения                             |
| `routing-random.test.mjs`                        | `93c2f42b32a2ed844d186dfee7a7df815bc5e3d245491f6560b31d05b1208a57` |      334491 |      334491 | без изменения                             |
| `routing-random.test.mjs`                        | `9593a695bf45730f23cd30211820adebc33ace56fee199a93b59a5fb83f5b47d` |       69349 |       69349 | без изменения                             |
| `routing-random.test.mjs`                        | `95c7468673bbf9829d16fc182d431810bd50fa06d1ccf8c24f33348379c1f474` |      478978 |      478978 | без изменения                             |
| `routing-random.test.mjs`                        | `9745e4e8d8e4011108061d92e9e314d39e21919c30a48eec740ad395677a3815` |      403755 |      403755 | без изменения                             |
| `routing-random.test.mjs`                        | `97b3763e3021dee074c5d689bd86f56dff1c5f1576057bca36d497696c0d19c3` |      640352 |      640352 | без изменения                             |
| `routing-random.test.mjs`                        | `9851e5ca93fb8ab9f37706b48eab8a9c2957528d46d7d3510008daa13151639f` |      762144 |      762144 | без изменения                             |
| `routing-random.test.mjs`                        | `988217e8b9224e7aa56b131d6c1c98677fa4da73ee2bc8d9109b565959875e03` |      595698 |      595698 | без изменения                             |
| `routing-random.test.mjs`                        | `9b2664228c36b17dff12f1a4b3954f0bc74d5c3b413aaf0dad8dba200919eccf` |      692278 |      692278 | без изменения                             |
| `routing-random.test.mjs`                        | `9b33c28902ebf4b81f5b202707f39aac3239e96f51df9ab675ec060cda5382c5` |      186407 |      186407 | без изменения                             |
| `routing-random.test.mjs`                        | `9b8ca84112eb54288bc6baefc03bb2b96a3ced3c5dfe4e29f98aac70af9fd274` |      638206 |      638206 | без изменения                             |
| `routing-random.test.mjs`                        | `9dc1aff901b674fe431c6c026e1826b379c4543dc3a3759b52162b4eb31d8589` |      484330 |      484330 | без изменения                             |
| `routing-random.test.mjs`                        | `a0da6cfb449b4dbe8d793840fe1bdc2d1609aa72c724a806a22007a7ea9e28cc` |      814182 |      814182 | без изменения                             |
| `routing-random.test.mjs`                        | `a1cea69d5c6efd56d3c59c0ab56654a04ff980bc4c5a495f7d8540671bb0ebbe` |      643971 |      643971 | без изменения                             |
| `routing-random.test.mjs`                        | `a467dbcbbd711c7902efb10fffda7deddfe50fce6b29cbba215a254a5c091d7c` |      437730 |      437730 | без изменения                             |
| `routing-random.test.mjs`                        | `a65cfa1c432ef306eb8d3d821eb5b117c7db10154d17082003e9b8e929fc87bc` |      323197 |      323197 | без изменения                             |
| `routing-random.test.mjs`                        | `a89f4cff87b9423588f57cac81f065f9ebdbc4ce3ec33eae141a0c2117f34222` |      242305 |      242305 | без изменения                             |
| `routing-random.test.mjs`                        | `aae84814b228b01e44d252c3ad63397c1f17320efdf3e474969c71c47f71db61` |      790643 |      790643 | без изменения                             |
| `routing-random.test.mjs`                        | `ab5ed387abc495f7e8cf65cf8ec945cbcc8d6c395b71df9638f4b4d82806ad78` |       86659 |       86659 | без изменения                             |
| `routing-random.test.mjs`                        | `ad83e928e2b59e0d03aa4bb8f74b027e27dd6a5cd219dfa8f17067737c4b49f0` |      707745 |      707745 | без изменения                             |
| `routing-random.test.mjs`                        | `af59915dbbea3a140d0dc8b097a848f5d5087db931747275a342ab28c6a1fb54` |      561182 |      561182 | без изменения                             |
| `routing-random.test.mjs`                        | `b05afc72498f10c744592e22e09f72308419b78754d166cd9fd81767f68f2a9e` |      766557 |      766557 | без изменения                             |
| `routing-random.test.mjs`                        | `b1ba287626922fe89e2b75430925abcb58bb9e3f82925ff9e3dd137717c63e73` |      903826 |      903826 | без изменения                             |
| `routing-random.test.mjs`                        | `b38983247b69c9eb838d3e369e86007258bed9b0acdeb6f54a33f4acdf709a83` |      530814 |      530814 | без изменения                             |
| `routing-random.test.mjs`                        | `b3abd2cc74b5b66b1a1123bb3be35af22ef77c38395a0321b0aac47d6504a1f5` |      957044 |      957044 | без изменения                             |
| `routing-random.test.mjs`                        | `b48275d62706cc276d44b2cede0b1fa44c209f6896ec2c93038c11fff9e56d65` |      742016 |      742016 | без изменения                             |
| `routing-random.test.mjs`                        | `b5c1331884d5a3881ab448688e485fe42e4194878653c5d3ad62a15cecda84c5` |      821969 |      821969 | без изменения                             |
| `routing-random.test.mjs`                        | `b87af35afad52557f3874ab665d34b5c45210946d4dd8029fbb648f94596d2ea` |      289667 |      289667 | без изменения                             |
| `routing-random.test.mjs`                        | `bad73e53a8f4946878a16a9288891b2447fa60582125b6f98246c08428e32ec5` |      568779 |      568779 | без изменения                             |
| `routing-random.test.mjs`                        | `bafc35c7b6736bd013910dd9927e81a6243e78422721ce5b5b2cf996648c94e8` |      454806 |      454806 | без изменения                             |
| `routing-random.test.mjs`                        | `bafc677d8425eab1fc14489405a37f995e8314a345b1b5cf2d340cef445931ba` |      937136 |      937136 | без изменения                             |
| `routing-random.test.mjs`                        | `bbd521bdf03469a97073f0b9b5fcd68d6d90fdddd4d1b74c213da13b0495aa6e` |      268113 |      268113 | без изменения                             |
| `routing-random.test.mjs`                        | `bbee92941127c963f877f8bc107d1c9bcb63e23cd7ab283e61aa64d57d79df16` |      293394 |      293394 | без изменения                             |
| `routing-random.test.mjs`                        | `bc26ac5ee4c5432dc3d3f349783e105a4b2b0ca860149fe966d0a0dcbdf21a44` |     1013131 |     1013131 | без изменения                             |
| `routing-random.test.mjs`                        | `bc6bcc0fd9363e80a7e83b4724154f89a426caf78fd5668427ca8727942ec4cc` |      935832 |      935832 | без изменения                             |
| `routing-random.test.mjs`                        | `bcc30b7959a7b191375eef834778762effd19985239fccf60448f0006af48124` |      595341 |      595341 | без изменения                             |
| `routing-random.test.mjs`                        | `bd73fd35e6e642fe79ab7455b20418b82406a06877c034c18af1d5480cc8c6c9` |     1119289 |     1119289 | без изменения                             |
| `routing-random.test.mjs`                        | `be08f0503ab65c88c1ba73bca11d2406050fc2b76876496eca5bd8a7a606f332` |      501643 |      501643 | без изменения                             |
| `routing-random.test.mjs`                        | `bea23e746da67b7408ea19a0d6dea972dcce1bce11679c207768c5ffc016796d` |      684170 |      684170 | без изменения                             |
| `routing-random.test.mjs`                        | `bf83b972cd9dfea23e537f1d5a2e79dad7da54b8cb69142840645632971af8f5` |     1071201 |     1071201 | без изменения                             |
| `routing-random.test.mjs`                        | `c0e7ebbb8edd952eea1431f399d46b5d29dbcd62399d8ee69b70a7d911427832` |      208707 |      208707 | без изменения                             |
| `routing-random.test.mjs`                        | `c13c6350da87af39d49f3954f6a1d661306838711d638672c5c95f2c6d569f1c` |      345290 |      345290 | без изменения                             |
| `routing-random.test.mjs`                        | `c6e876691e653487beef5073394605551cad9d17851571ffe8b2f8d5bb5746a4` |      895686 |      895686 | без изменения                             |
| `routing-random.test.mjs`                        | `c7a092ee944b405737528cdb80c441f845d9d74ecf169be8827e4144c6159275` |      515556 |      515556 | без изменения                             |
| `routing-random.test.mjs`                        | `c8ddc5fddb99f11b5ad5409b0398817b0818f82109cd9d975843ce20aef0f2d0` |     1000693 |     1000693 | без изменения                             |
| `routing-random.test.mjs`                        | `c922403702a931ce144f3aa8912a5d57de3b75f5a56b993705b44d3a38da3b74` |      152586 |      152586 | без изменения                             |
| `routing-random.test.mjs`                        | `cab9b153217f8887dc90f58952c1309bf4d1a5774bbe9781c23b97a5a47da7af` |     1032589 |     1032589 | без изменения                             |
| `routing-random.test.mjs`                        | `cbfcbb249a2d4ccad5d1d9f9a7fc0d246f9a8b2077fa5894c2f489e56e5f9c2e` |      920481 |      920481 | без изменения                             |
| `routing-random.test.mjs`                        | `ccc639be018a5641861a7d1125205fdfd2d505d5747e02893a932fd84ad2a198` |     1173285 |     1173285 | без изменения                             |
| `routing-random.test.mjs`                        | `ceec2ebe539d9837dd0b48b5e599bdc6a08a12035b05dc9ae411195782250f42` |      822720 |      822720 | без изменения                             |
| `routing-random.test.mjs`                        | `cfde893552040e87ef7f136f1dc192d1ab0a892ebfd157767bf4407303a4bf96` |      162143 |      162143 | без изменения                             |
| `routing-random.test.mjs`                        | `d0f3e80670acd658c0d111120e1ed2f6a0461cffc5964057575c103c06dd8f62` |      196148 |      196148 | без изменения                             |
| `routing-random.test.mjs`                        | `d376ae94abd9b658bcf2d81c9b8c3903bb807ff527fdce7c715b4a06fd297130` |     1038212 |     1038212 | без изменения                             |
| `routing-random.test.mjs`                        | `d557ba641c2c5dd2cd599f0a0e9a4cf7b15b0636ddb636cbce8b4a4db466bbac` |      483922 |      483922 | без изменения                             |
| `routing-random.test.mjs`                        | `d60c811fbf52c6363aa78801294a16d42ad9209c2a321e4ec22e9e9309ead278` |      914644 |      914644 | без изменения                             |
| `routing-random.test.mjs`                        | `d75b4a31f4d4608a60da092f94e3a0763aca796c24ceed32fb3cafdae61f09bb` |      279256 |      279256 | без изменения                             |
| `routing-random.test.mjs`                        | `d8a3e822d256db5267c34a6169aa28cf68327a2207f531bf065c30b323977980` |      239444 |      239444 | без изменения                             |
| `routing-random.test.mjs`                        | `d8d10702f5ec73a03d28bbc7cd1091be336f59a6ee5b1d27776a5235b070f161` |      462694 |      462694 | без изменения                             |
| `routing-random.test.mjs`                        | `da5b2e07850f5527f98c823cdb4eedb54f237415870ebb64fb7be23388aa8a20` |      813524 |      813524 | без изменения                             |
| `routing-random.test.mjs`                        | `dba29e77dc9b437f23a6bec1d771e33c1408927f38de8b773d3109004ca76de2` |     1274839 |     1274839 | без изменения                             |
| `routing-random.test.mjs`                        | `dc46635882915c62ceee8ed1d16234418771d1b75c5472ff1ded967e7f707f16` |      537702 |      537702 | без изменения                             |
| `routing-random.test.mjs`                        | `ddce246f3eadfc67bc066d2565fdd985f2e48da4c788cae7cbac2ddb8e79e878` |      906400 |      906400 | без изменения                             |
| `routing-random.test.mjs`                        | `de7395fbe900ffbf04810438d332f802ce2f2e5472a72dc431b6f45c9442974e` |      313278 |      313278 | без изменения                             |
| `routing-random.test.mjs`                        | `e0771904fbfd487dd572585e8c571106f26854d3f86a9d3b99633763c75292f3` |      234306 |      234306 | без изменения                             |
| `routing-random.test.mjs`                        | `e098a1f87490a119f5264ca46120ba14a5ad204823a01a2d74cbfd1187dea508` |      875408 |      875408 | без изменения                             |
| `routing-random.test.mjs`                        | `e11261edb28d658811e7a9600ad49d7b15d0ad1a1fd8d7c7e96270a485b740fb` |      403635 |      403635 | без изменения                             |
| `routing-random.test.mjs`                        | `e4db3d287bf40bce3804521f807c1a39f13496d7002572b71fd79b51f4bf7e87` |      950896 |      950896 | без изменения                             |
| `routing-random.test.mjs`                        | `e5096ed02111f5f11c9565e141acaa1bbdf661889d971323ffeb0fb5c7942cbc` |      468161 |      468161 | без изменения                             |
| `routing-random.test.mjs`                        | `e636834eb09e9c09ac140f717e3afc4d90272c837b0a673be16c3ab7bac10426` |      352553 |      352553 | без изменения                             |
| `routing-random.test.mjs`                        | `e77f10188e33a3815ded8165a573450e616efa88353042a9e7b7753c47ca2402` |      877488 |      877488 | без изменения                             |
| `routing-random.test.mjs`                        | `e7c1d143400c9b0a2a84968ba5ddbe0ad09cd59411c06fb9488ad540e42fd8dd` |      264009 |      264009 | без изменения                             |
| `routing-random.test.mjs`                        | `e9cd45419d670cdc41525782ffa3f3cb666efe247797e1842bc8ce5bad47a912` |      556803 |      556803 | без изменения                             |
| `routing-random.test.mjs`                        | `e9ef0ba353f70231a64bc528ae73fb3e1052b7c67a8189cfc917c87fcf1a0938` |      838957 |      838957 | без изменения                             |
| `routing-random.test.mjs`                        | `eb283a2bb3bf7429d5f291ed5e95a0aa7403c4abbfb3cf11baf85d57ba625844` |      748930 |      748930 | без изменения                             |
| `routing-random.test.mjs`                        | `eb773e77875782fa23b6c20e3e3e13470e8079d83f0e606132f1d7d5e81226bb` |      650108 |      650108 | без изменения                             |
| `routing-random.test.mjs`                        | `ec9607a478dc161284044afc55ab02be698d85525602422c171cb68b6e17deb3` |      270406 |      270406 | без изменения                             |
| `routing-random.test.mjs`                        | `eccdac08e8709b244430b6253af9b5f2910db612d4d7821e05667c99a164a3f9` |      401282 |      401282 | без изменения                             |
| `routing-random.test.mjs`                        | `f1c907cced5a0cf4dd98e0854aa43bb882809af6186c8015d9f562e9778996da` |     1436989 |     1436989 | без изменения                             |
| `routing-random.test.mjs`                        | `f3823da5f4e91c013fc73d5f977463b7916eaa759891d020798151e9a5d07e75` |      901808 |      901808 | без изменения                             |
| `routing-random.test.mjs`                        | `f6a8f1fcb488d6469bd635a5c133f0070734fab71995f68b0d8b2bda6188705e` |       88001 |       88001 | без изменения                             |
| `routing-random.test.mjs`                        | `f77ae33959b9d9bfd53a2aea92bab96ce765a2861ed6e8e5cebfc4b8fe55cd1f` |      747598 |      747598 | без изменения                             |
| `routing-random.test.mjs`                        | `fba2283827d9b90211b9ff5e929a0b24926eb4d7d057aa0488559c6edc2440f8` |      424255 |      424255 | без изменения                             |
| `routing-random.test.mjs`                        | `fce7d788aaad5158af93287788904ca35a8ef08d1aaa8112b6d4673fbd3126d0` |      430375 |      430375 | без изменения                             |
| `routing-random.test.mjs`                        | `fe21029d8906f0a89157e88ccac6712dc7013768dcb38229f5b527dbf8f9760e` |      521014 |      521014 | без изменения                             |
| `routing-random.test.mjs`                        | `fff224dc67cb68036c344d92bb21eddb01296db600941b3fc869a67c998d74be` |      492695 |      492695 | без изменения                             |
| `routing-regions.test.mjs`                       | `1db4f7c68b4d57bc3a08839a34361b3838cbb119e7ee769990e864aaf91b08f2` |      368279 |      368279 | без изменения                             |
| `routing-regions.test.mjs`                       | `2f862838af190ba243ccbefc8e3dd787669dc8794ae4b1b96d2ea31e5b41384c` |       13308 |       13308 | без изменения                             |
| `routing-regions.test.mjs`                       | `3fed4dc16102d2816d80464cb6294a6808af0b198edd33e35e802c4fd27b5139` |       24343 |       24343 | без изменения                             |
| `routing-regions.test.mjs`                       | `565046ecc91d1d652a8d8c24da7fcaecc29f872fd4b7131a99f2904ce220a237` |      337595 |      337595 | без изменения                             |
| `routing-regions.test.mjs`                       | `b040bd13f5e23fe808bb636d1d66cc52a4a9ad3c1ab3c13c3461404f2be29adb` |   нет плана |   нет плана | без изменения                             |
| `routing-regions.test.mjs`                       | `d434577e260fcc7dafce6d594932a0965f6c25c715fa739749402f9bd170cf04` |      180840 |      180840 | без изменения                             |
| `routing-regions.test.mjs`                       | `ef913740403b7dc56d1c99d48ea69681415ef45738bc02f05e9ed91e74087d6e` |       47199 |       47199 | без изменения                             |
| `routing-return-continuation.test.mjs`           | `20a4c1388185f27fcb5c3e3fb634eec4a8726c1a784e42ac4cad2b0b89da2687` |      362184 |      362184 | без изменения                             |
| `routing-return-continuation.test.mjs`           | `7a87a69a9df6868cef0dd43c82314a584705e3e3cd1f6578973a4558a165c874` |      133732 |      133732 | без изменения                             |
| `routing-return-destination.test.mjs`            | `212e1b95d22c5e0296e72bf77145276702440bf135d7b36703fba22e1bb00896` |       83991 |       83991 | без изменения                             |
| `routing-return-destination.test.mjs`            | `4e2e41319559763096f9b7b410e47f6e5ffcad87c536d89aa7c64a851d30f824` |       62503 |       62503 | без изменения                             |
| `routing-return-destination.test.mjs`            | `b2734d7b0deda935e1489a0eaee0e79ac81ba156af2eb97dcfd580f009d5ae46` |       72459 |       72459 | без изменения                             |
| `routing-return-economics-selection.test.mjs`    | `4d2106b5a40a7edba159eb002dd3a423d503354ff544274a93bdd168f0538e1d` |        7200 |        7200 | без изменения                             |
| `routing-return-economics-selection.test.mjs`    | `87bf9a886217e3cfe9546931552230aac7eb86b0ea3c4871eba7de15c54c7317` |       10000 |       10000 | без изменения                             |
| `routing-return-economics-selection.test.mjs`    | `8b2d865e7ef3f85a0859fefaa6d10697a9694d858842b26f0ee0af17aa2f8724` |       12000 |       12000 | без изменения                             |
| `routing-return-economics-selection.test.mjs`    | `b693dbb9f1e7341c62b58d5510485d74fa493cf25a7c8cc33e38dfccce2d0725` |       20000 |       20000 | без изменения                             |
| `routing-server-time-regression.test.mjs`        | `e7c4b72f8b60dd8c76060051de4d6fa89ca0c32dea666bae9b113b165fecd9ee` | не измерено |   нет плана | не сопоставлено                           |
| `routing-unconfirmed-rates.test.mjs`             | `12370d779dee013669564b17238d8a39dbe2f58e7f37d554275870acc08c22b6` |      123529 |      123529 | без изменения                             |
| `routing-unconfirmed-rates.test.mjs`             | `3c2509f8d830887ab485bd062ee0d8f9cf56a463d7a88f97747769d0d7dffeac` |     1153149 |     1153149 | без изменения                             |
| `routing-unconfirmed-rates.test.mjs`             | `a33f0b9a96804cbc355187a956d733c7b4df2356f2a2ea7beff54c56cf1b4f57` |      279529 |      279529 | без изменения                             |
| `routing-unconfirmed-rates.test.mjs`             | `a62dd62ae01fc949840de417c6dea9af9744fc8e112341d6eccadb411c31ca5e` |       45529 |       45529 | без изменения                             |
| `routing-unconfirmed-rates.test.mjs`             | `c91c9b65787d29d4b82f26a7d4b0c6a8c1d82851cbcd857e2d5231ac935f5518` |   нет плана |   нет плана | без изменения                             |
| `routing-view.test.mjs`                          | `099965ae7dc9ca8f39ad5875d7b7e57e6801db88a05763970918dba345e75e30` |     1071201 |     1071201 | без изменения                             |
| `routing-view.test.mjs`                          | `63b0eebdefdda5034a4aeb40c7684953fca4887a67fadfd9fb943393acae108c` |      208707 |      208707 | без изменения                             |
| `routing-view.test.mjs`                          | `6d7f330cb912828042254b7cb834079108a7c609caba16cd62488177b8dcc10b` |      166465 |      166465 | без изменения                             |
| `routing-view.test.mjs`                          | `87f11f3055403d325662d7db3237423ed7384cc97908cdeb1b262e1e66b9c17f` |      484330 |      484330 | без изменения                             |
| `routing-view.test.mjs`                          | `97575a59a5684dfa4da67fdc1d9591c14294edc5c6eafda47e15469c7564caf1` |      112316 |      112316 | без изменения                             |
| `routing-view.test.mjs`                          | `bd43d7b7c1998475bec33092ed3f55819fa75259beef2d0bfb3b82f41b98af25` |      643971 |      643971 | без изменения                             |
| `routing-view.test.mjs`                          | `c896e73f3105c1251fe6441de27a21f795de2d0fd9279e8702216861e9a84e4c` |      403635 |      403635 | без изменения                             |
| `routing-view.test.mjs`                          | `e3ab5ca8e0fbe189056d07821dd0db4052aaf2267efbdad5609e5fcb44d5587f` |      279256 |      279256 | без изменения                             |
| `routing-view.test.mjs`                          | `e67e136acf5cda80753fda4afbe05f1bef03ab7eaed9ca12666dc4df7cf91251` |      814633 |      814633 | без изменения                             |

## Автоматический перечень относящихся к маршрутизации файлов

Это широкий поиск по содержимому тестов/fixtures (`routing`, `route-builder`, вызовы ядра, `materialize` и общие fixture-файлы); наличие файла в списке не означает, что все его отдельные задания попали в таблицу. Семантический полный ручной аудит всех генерируемых значений ещё нужен.

- `__tests__/isolation/assistant-draft-loads.test.ts`
- `__tests__/isolation/assistant-draft-server.test.ts`
- `__tests__/isolation/ati-contact-click.test.ts`
- `__tests__/isolation/routing-assistant.test.ts`
- `__tests__/routing/ati-points.test.ts`
- `__tests__/routing/expected-quote.test.ts`
- `__tests__/routing/service-price.test.ts`
- `__tests__/traffic/routing-key.test.ts`
- `__tests__/traffic/twogis-provider.test.ts`
- `audit/mass-quality.mjs`
- `audit/routing-quality.mjs`
- `tests/assistant-browser.test.mjs`
- `tests/ati-cache-lifecycle-11.test.mjs`
- `tests/ati-contact-paths.test.mjs`
- `tests/ati-contact-provenance.test.mjs`
- `tests/ati-coverage-offline.test.mjs`
- `tests/automatic-chain-acceptance.test.mjs`
- `tests/availability-abc-13a.test.mjs`
- `tests/availability-abc-13a1.mjs`
- `tests/availability-abc-economic-paths-13b.test.mjs`
- `tests/availability-abc-plan-13a.test.mjs`
- `tests/availability-adapters-13a.test.mjs`
- `tests/availability-attachment-13a1.test.mjs`
- `tests/availability-benchmark-13a.mjs`
- `tests/availability-boundaries-13a.test.mjs`
- `tests/availability-boundaries-13a1.test.mjs`
- `tests/availability-conflicts-13a1.test.mjs`
- `tests/availability-contract-13b.test.mjs`
- `tests/availability-coordinates-13b.test.mjs`
- `tests/availability-diagnostics-13b.test.mjs`
- `tests/availability-evidence-factors-final-13b.test.mjs`
- `tests/availability-evidence-relations-13b.test.mjs`
- `tests/availability-external-cases-13a1.mjs`
- `tests/availability-found-pool-13b.test.mjs`
- `tests/availability-input-guards.test.mjs`
- `tests/availability-isolated-load-matrix-13b.test.mjs`
- `tests/availability-market-13a1.mjs`
- `tests/availability-market-13a1.test.mjs`
- `tests/availability-pipeline-13a.test.mjs`
- `tests/availability-shadow-13b.test.mjs`
- `tests/candidate-scope-api.test.mjs`
- `tests/commercial-opportunities.test.mjs`
- `tests/commercial-segments.test.mjs`
- `tests/consolidated-fixtures.mjs`
- `tests/discovery-abc-chain.test.mjs`
- `tests/geo-federal-city.test.mjs`
- `tests/labour-advisory.test.mjs`
- `tests/load-availability-abc.test.mjs`
- `tests/load-availability.test.mjs`
- `tests/logist-mobile-route-builder.test.mjs`
- `tests/manual-order-contact.test.mjs`
- `tests/null-date-consumers-111.test.mjs`
- `tests/preliminary-mode-api.test.mjs`
- `tests/preliminary-mutation-api.test.mjs`
- `tests/preliminary-prepare-guards.test.mjs`
- `tests/preliminary-server-availability.test.mjs`
- `tests/preliminary-service-chain.test.mjs`
- `tests/preliminary-working-path.test.mjs`
- `tests/pricing-estimate.test.mjs`
- `tests/route-builder-audit.test.mjs`
- `tests/route-default-flags-audit.test.mjs`
- `tests/route-geocoder.test.mjs`
- `tests/route-load-date-regression.test.mjs`
- `tests/route-preparation-postgres.test.mjs`
- `tests/routing-adapter.test.mjs`
- `tests/routing-api.test.mjs`
- `tests/routing-chain-variants.test.mjs`
- `tests/routing-consolidated-calendar-audit.test.mjs`
- `tests/routing-consolidated-directed-audit.test.mjs`
- `tests/routing-consolidated-exchange.test.mjs`
- `tests/routing-consolidated.test.mjs`
- `tests/routing-core.test.mjs`
- `tests/routing-distance.test.mjs`
- `tests/routing-dst-audit.test.mjs`
- `tests/routing-economics.test.mjs`
- `tests/routing-fixtures.mjs`
- `tests/routing-fresh-phones.test.mjs`
- `tests/routing-intracity-audit.test.mjs`
- `tests/routing-large-pool-chain.test.mjs`
- `tests/routing-logic-integrity.test.mjs`
- `tests/routing-long-drive-audit.test.mjs`
- `tests/routing-optimality.test.mjs`
- `tests/routing-pickup-gate.test.mjs`
- `tests/routing-preferred-consolidated-audit.test.mjs`
- `tests/routing-random.test.mjs`
- `tests/routing-regions.test.mjs`
- `tests/routing-return-continuation.test.mjs`
- `tests/routing-return-destination.test.mjs`
- `tests/routing-return-economics-selection.test.mjs`
- `tests/routing-router.test.mjs`
- `tests/routing-server-time-regression.test.mjs`
- `tests/routing-unconfirmed-rates.test.mjs`
- `tests/routing-view.test.mjs`
- `tests/selected-ids-13a.test.mjs`
- `tests/selected-ids-collisions-13a1.test.mjs`
- `tests/support/route-script-execution.mjs`
- `tests/tenant-routing-111.test.mjs`
- `tests/tsconfig.json`
- `tests/vehicle-features-in-builder.test.mjs`

Отдельно: 50 deterministic synthetic fixture из `route-builder-development-state.md` сопоставлены на этих версиях; F-TTL/F-LONG — новые сценарии, для них сравнение с reference не является baseline-сравнением старого конвейера.

## Уточнение к прежнему A7: C не завершён

Приведённые ранее 350 пар не учитывают stateful distance-store и `labourEnforce` в отпечатке, поэтому это не полное сравнение каждого вызова и не основание утверждать отсутствие снижения. Для двух ранее найденных увеличений отдельно повторно проверены общий `pickupFeasibility` для каждой погрузки и `validatePlan`: оба прошли (`artifacts/a7-verify-increases.log`, локальный некоммитируемый артефакт). Другие прямые генераторы и новые fixtures поимённо с лучшим остатком и валидатором не воспроизведены; 74 непарных вызова нельзя представлять как парные. Полный capture inputs/store и replay baseline не выполнены. До этого C остаётся открытым, а не доказательством отсутствия регрессии.

## Решение по ограниченной попытке A7

Сделана одна ограниченная попытка на `routing-return-continuation.test.mjs`: обёртка фиксировала запросы `store.load`, ответы и вызовы `save`; baseline и текущая версия по 4/4 теста, по 2 вызова load, 11 запрошенных пар и 2 строки ответов, наблюдаемые данные совпали. Это не полный снимок закрытого состояния store: обёртка видит только запрошенные пары. Восстановленное окружение не содержит прежние `artifacts/a7-traces*.json` и входы 74 непарных вызовов, а старая трасса сохраняла лишь булево наличие store. Поэтому эти 74 вызова, их полное состояние, прямые генераторы и изменения остатков для них **не сопоставлены**. По решению техруководителя A7 закрыт как документированное ограничение, без утверждения отсутствия снижения и без повторных попыток.
