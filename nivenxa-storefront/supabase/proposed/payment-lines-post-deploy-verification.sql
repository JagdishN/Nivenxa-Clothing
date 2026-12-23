-- LIVING PAYMENT LINES AND EXISTENCE ANSWERS (package 7n, 20261231999850, CR-11 and CS-03): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT only if
-- every check passes. The behaviour is proved by the DB tests living-payment-lines-test and living-existence-answers-test and by the browser suite synthetic-ui-payments.
-- The parts are added up from the stored records, not through the view: the view shows a person only what they may see, and the installer is nobody's manager.
with fx(sig, apt, who, before_md5, body_md5) as (values
  ('biz_add_expense_document(uuid,text,text,text,bigint)', 'e.apartment_id', '', '9da607ac47bdd91ddab16f2e0465a5d0', 'eaa62bb08bbb83156d2b438355804e3d'),
  ('biz_add_money_document(uuid,text,text,text,bigint)', 'm.apartment_id', '', '7a987386dc5c7f3b777e0ea4933e574e', '0b1a2f54a124dc1c6047f2557831f729'),
  ('biz_add_recovery_topup(uuid,date,numeric,text)', 's.apartment_id', '', 'f004e55e5a802dba0abc6c4fc9a4c939', '95769e7673748cbd76a340c7bc6e5968'),
  ('biz_apply_category_default(uuid)', 'e.apartment_id', '', '9ac4a7107b50ec00386eb25aaee345f0', '756e479df102f948ece25f938aec18a4'),
  ('biz_apply_change(uuid,boolean)', 'q.apartment_id', '', '1f8870d0e8b0e4b39ddded7772ee8bbf', '27bdaa7e82f4f29e24b2cfa4f402416f'),
  ('biz_apply_maintenance_policy(uuid)', 'per.apartment_id', '', '027e9058c0b8878e2261bdbbc6562e1d', '0c5b23694526da80d7debe12ac776e9d'),
  ('biz_apply_reimbursement_to_bill(uuid,text,date,numeric)', 'v_apt', '', '81e05ea9a11ad8f85cbb7ac79a8e2d63', 'ead1c6eb685735976f293293b3b68ebf'),
  ('biz_apply_service_gap_adjustment(uuid,uuid,boolean)', 'g.apartment_id', '', '4f1f4143a42742eb48be3697735420ae', 'cb0083130255c94771ae21f006677ada'),
  ('biz_apply_unapplied_money(uuid,text,jsonb,numeric,text)', 'p.apartment_id', '', '452e897f1ac4a5a8e60ed02fd65fa395', 'c74a1b3a9070331c6dc0425385fe4cea'),
  ('biz_approve_expense(uuid)', 'e.apartment_id', '', '0f61e444f4cdd0904301c3c5b7a02569', 'd37135b017e99cf5ac3ca0dddcef6bf9'),
  ('biz_bank_import_confirm(uuid,text)', 's.apartment_id', '', '055ae0b5941c15e030c612d0fa298116', 'e6762747f50a9bee58a6bbc9956e44a3'),
  ('biz_bank_import_discard(uuid,text)', 's.apartment_id', '', 'd7147204bf1bf0b6e2b59c86dcbc5dbc', '9951180eeaee72640fcce89c1551bd47'),
  ('biz_bank_match(uuid,jsonb,text,text)', 'l.apartment_id', '', 'e5d47509fc4330f59a29aaae52bf96d6', '3b79625363877a8f1aa9ed93d0b76784'),
  ('biz_bank_record_from_line(uuid,jsonb,text,text,boolean)', 'l.apartment_id', '', '84381f569662a915e0949df9e365c16e', '47fd7b9e0884800763f376c382932dc2'),
  ('biz_bank_suggest(uuid)', 'l.apartment_id', '', '78c8b376ffb49a3c511e467ed879d0ba', '0a0ec28aa85cefe19c3ecba87c165097'),
  ('biz_bank_unmatch(uuid,text)', 'm.apartment_id', '', '6b72339e3dbcc76ac99d64663e70ef6a', 'aab572f5ab0736624f24b35efa726359'),
  ('biz_calculate_period(uuid)', 'per.apartment_id', '', '7724900b92c3e849fb7b9cb5655e2d19', '0fdf87c09a0ce87dca6b6cb6177df054'),
  ('biz_complete_governance_recovery(uuid)', 'q.apartment_id', 'q.requested_by', 'fedacbd75babdd1bbdf2984d54838079', '1a4397dcdcf87318fd96523302268810'),
  ('biz_correct_expense(uuid,text,numeric,text,text,date)', 'e.apartment_id', '', '9aa34660684e13064b3a569221348f59', 'a28a5a47e1596a2c7afacabfe9fb6b1b'),
  ('biz_create_planned_recovery_schedule(uuid,boolean)', 'e.apartment_id', '', 'cef883fb0b66350b88c5853dbd4c59e9', 'e7cf12f0a1c1e28f9fb1aeda912189bd'),
  ('biz_create_recovery_schedule(uuid,jsonb,integer,date,text,uuid[],numeric)', 'e.apartment_id', '', '2fbdbe37df9ba7d70efb701544ab4f67', '44812e6e4f66e0d1f0d9648d7b67ee34'),
  ('biz_create_responsible_recovery_schedule(uuid,integer,date,text)', 'e.apartment_id', '', '49d2b21c80f7ff59a9494d270f63d003', '604196afbb707aaaec7c480ad6786a7e'),
  ('biz_decide_advance_transfer(uuid,boolean,text)', 't.apartment_id', '', 'e1fcdbf2f072454528c400b7bbd2dbd9', '65ce684b7ab36fd36b225a9e5e1e629c'),
  ('biz_decide_approval_policy(uuid,boolean,text)', 'q.apartment_id', '', '743130bb992cecac17d0e66ce3260b11', 'b86e1426d0398813ced9a1ea2978ea24'),
  ('biz_decide_change(uuid,boolean,text,boolean)', 'q.apartment_id', '', 'f24a5e603abe744d50db895ea9a3b174', '8c4d6636957891a5bcdf41a8f75e28ee'),
  ('biz_decide_governance_change(uuid,boolean,text)', 'q.apartment_id', '', '1a6f277868486e9afbba8ca93f37213d', '5353e3e88c131e1c5610ec687a50f086'),
  ('biz_decide_join_request(uuid,boolean,text)', 'r.apartment_id', '', '84e3887d2ac1a7198e954744b05f712b', 'd38d8ce95e66ecc6258e86954138ed2b'),
  ('biz_decide_money_entry(uuid,boolean,text)', 'm.apartment_id', '', '6fe9db7c84c2fcd92ae2e371bc9dcc39', 'dc02590c9ec3818050ba82cb1b4460b4'),
  ('biz_decide_recovery(uuid,text)', 'e.apartment_id', '', '56415dce210ace91767664d81135f8c4', '8fdf6b416bf465ad5f7defcebc302f0a'),
  ('biz_decide_service_gap(uuid,text,text,date,integer,boolean)', 'g.apartment_id', '', '5010790286097a9d8f81fedaca8fe002', '5a55e9f8d73ce3eefcd441c2f16a8f4d'),
  ('biz_deduct_deposit(uuid,text,date,numeric,text)', 'd.apartment_id', '', 'fbf7574cf239c09fdd2c69be4b84ee59', 'b80315bebd47ae0ef9a9aef311c51cab'),
  ('biz_end_flat_relationship(uuid,date)', 'r.apartment_id', '', '00705f1fe3ce1c497ee68091f606d0f0', '5d2e132f2f39fac00a988bf6ba9242b8'),
  ('biz_expected_resident_cancel(uuid)', 'e.apartment_id', '', 'f03e2c377e2c041ebe5474aa153809ba', 'e6502530c10a6eb6d416979e24fe22b1'),
  ('biz_expected_resident_link(uuid,uuid,date)', 'e.apartment_id', '', '9ca7f063306cd91b9e49ec3ad0e2d75a', '94c169e0c10c4e2794cc62500073160b'),
  ('biz_extend_due_date(uuid,date,text)', 'per.apartment_id', '', 'a658ac879dc25a2903de1d3b88c4107e', '9322f1b5b5712b2cea6105184ff37162'),
  ('biz_extend_flat_due_date(uuid,date,text,boolean)', 'b.apartment_id', '', '309307462a584d7651355362a6606b33', '1746e9bc5a3f13fd2a7da718a8ecf988'),
  ('biz_flat_config_set(uuid,date,numeric,boolean,text,text)', 'v_apt', '', 'bb3280796bc122b591738cc304d8efff', '5e7cacc0fe4dd08b7b3175f4af2cfd7c'),
  ('biz_flat_occupancy_set(uuid,date,text,text,text)', 'v_apt', '', '2b6791ac6d926e327bb90b41454b1369', 'b446dff42a30f5587772b476eb27c174'),
  ('biz_grant_role(uuid,text,date)', 'm.apartment_id', '', '718af8d0c985761d4709fdc8af16aa93', '7308f3a2e464c9a62bf4c7bfbaeed691'),
  ('biz_i_water_map_write(uuid,date,uuid,text)', 'm.apartment_id', '', '3969cd4824749963945e2574c5612ad8', '22bd852ea03c9f267d53ee8b7643c84e'),
  ('biz_import_confirm(uuid,text)', 'b.apartment_id', '', '005389159368a64474f5a7258b0140ce', 'a98d9cce8766142a3b32fc720a71deb9'),
  ('biz_import_discard(uuid)', 'b.apartment_id', '', '7e80be4c3405921a625a6074ecb2175d', '15d4c0d91debdd74c258ccad30466989'),
  ('biz_meter_evidence_register(text,uuid,text,text,text,bigint,text)', 'v_ap', '', '67d1abf29a2f6ba20d44733b29f0765d', 'edf603689dcc7462a03ba50fdca85da0'),
  ('biz_meter_fault_acknowledge(uuid)', 'n.apartment_id', '', 'edacd466db3abb1c6b26eec85521a344', '2babed2cb0be5d7f9d25f86de2ad9943'),
  ('biz_meter_fault_apply_charges(uuid)', 'per.apartment_id', '', '776094163b4a892784032469ed7ec247', 'a07bd3cabaa9e021a38bb70a8a7c1de2'),
  ('biz_meter_fault_charge_preview(uuid)', 'per.apartment_id', '', 'faa964275a21678afb5e2e457c3c99cb', '9751483ffccddafb8c4867717b4b0356'),
  ('biz_meter_fault_close(uuid,text)', 'f.apartment_id', '', '0d0f30d178c4a9de1917e6b65439f34d', '390a4fa90ceb76809dc3f9a220d372f3'),
  ('biz_meter_fault_confirm(uuid,numeric,text)', 'f.apartment_id', '', '471b93ce32a3ea6cf4f8116a1c0c20c4', 'ccb401a30acd6ecdd3917c48bb7fba8d'),
  ('biz_meter_fault_report(uuid,date,text)', 'm.apartment_id', '', '4ad6b0cbb2ccf9e33f6c462102d3c8a0', 'b85d1e1f870559c48a0abb86011eca7b'),
  ('biz_meter_replacement_authorise_recovery(uuid,text)', 'r.apartment_id', '', 'd62911741ccf1ba3d64cd6f0274e56fb', '5b44837a9922e38c8763606f48e56480'),
  ('biz_meter_replacement_link_expense(uuid,uuid)', 'r.apartment_id', '', 'c7ac8cf146f50f3b6d3af7a0622faf1d', 'fcd02de1ec24aff14a48eebca52f50c6'),
  ('biz_meter_replacement_record(uuid,text,date,numeric,text,numeric,numeric,numeric,text)', 'f.apartment_id', '', 'a99621ef4703fae1afa8dfef2088bd8e', '7eb1a93d8959b19c5ad79292225fb9ca'),
  ('biz_meter_replacement_verify(uuid,text)', 'r.apartment_id', '', '07d94e3b7a6f9f9bc96fa629ac085cc3', '73b180683329c27eb416ef6f0c02205b'),
  ('biz_notification_mark(text,uuid,boolean)', 'n.apartment_id', '', '59b13cf520e3ea8e61e0d80215763462', 'c4b9e3bde4abfe133d2a1f09b15c95d7'),
  ('biz_opening_confirm(uuid,numeric,boolean,text,jsonb)', 'i.apartment_id', '', '776d6785b32b88dcbf32526deeaf107d', '20c1ac07eabb2e51ecfdc538f33ffbd4'),
  ('biz_override_expense_recovery(uuid,text,text)', 'e.apartment_id', '', '8eb761dd233d2d19e478e063eda62a92', 'c40737fbc057bb7daa3992cbb4a112a1'),
  ('biz_pay_expense(uuid,text,date,numeric,text)', 'e.apartment_id', '', '6602ff3d3fecb570b6ed2d6b77bea54d', '6fb5c2297f8470cf720daab5f6807215'),
  ('biz_plan_expense_recovery(uuid,date,integer,boolean)', 'e.apartment_id', '', '2499b9beb3c4300766f74eb3cf2157d6', '8a0fafa6181c67764a4707dbda805fb0'),
  ('biz_post_adjustment(uuid,uuid,text,numeric,text,text)', 'v_apt', '', '8d2b4f9ddc091c2080368cbcc3a08b20', 'f4fb90b7d4a8aef2d253171874f337ee'),
  ('biz_post_late_charges(uuid,uuid[])', 'bt.apartment_id', '', '70d9220290f32b98fa229302fd4d3af1', '648ae02ef2f4140c5f27340aae0ea980'),
  ('biz_preview_role_end(uuid,text,date)', 'm.apartment_id', '', '1b9525bb62bc3c8f4ca0c76f602e7381', '27289c5acace6acbb02a35ac496f5304'),
  ('biz_propose_budget_outcome(uuid,text,numeric,uuid,text)', 'r.apartment_id', '', 'a9542f4b52ebd1f6fb594dac6e5956f0', '58a06e7bf65f500320be74c6ec9b626b'),
  ('biz_propose_flat_config(uuid,date,numeric,boolean,text,text)', 'v_apt', '', '0bac0db4f8cd70dac16d298444198b85', 'd0f8be7cd32ba2f1380437e9913fd6cf'),
  ('biz_propose_flat_water_mode(uuid,date,text,text)', 'v_apt', '', '14a96bc454e1f5d4db9b71fc09732bb7', '8a0b0b3cdc941a3b149cd30ed1e602b8'),
  ('biz_propose_service_gap_decision(uuid,text,date,integer,text)', 'g.apartment_id', '', '1bad51e40f38cbcd68736e9403501f22', 'd555c16b081246bdeeae97daa5e1d18d'),
  ('biz_publish_period(uuid,text)', 'per.apartment_id', '', 'aa5c994d1b909cd764184969412b947c', 'a0b1de11540bbfacf70c44369095f76b'),
  ('biz_raise_bill_dispute(uuid,numeric,text)', 'b.apartment_id', '', '5bd2b30c4c154cc77cfcfb932414e31a', 'c66598db1c2ed8f0300066b88391f745'),
  ('biz_reading_photo_failed(uuid,text,text,integer,integer,bigint)', 'p.apartment_id', '', 'a16d62b3771c69756cc09c15a718f8d4', '5247ffe7667f211ade85adbafe2fa87c'),
  ('biz_reading_photo_mark_uploaded(uuid)', 'p.apartment_id', '', 'd7bbd62704c394eb48a1cfd8b6372daa', 'e43353643258f4d0f1ec7759d5520ea8'),
  ('biz_reading_photo_record(uuid,jsonb,text,text,integer,integer,bigint)', 'p.apartment_id', '', '8139b5c9f4cf29ebcfa57fee5841b0b6', '1a18ce9f329c45b05def6983f5e7706e'),
  ('biz_reading_photo_reject_item(uuid,text)', 'i.apartment_id', '', '5d3acf6336865534a7a28919e3221bda', '2a45d0b5afa98744ed069387e49262ca'),
  ('biz_reading_photo_retry(uuid)', 'p.apartment_id', '', '8bcca5db860333bb0ed987b13d136e18', '7d6861536861928ab687a0579503e3c5'),
  ('biz_reallocate_payment(uuid,text,jsonb,jsonb,text)', 'p.apartment_id', '', 'a13c2af00c4f06ccde1fca8b0ea2ee1f', '44be2f461e366119305d95b06675eed2'),
  ('biz_recognise_expense(uuid)', 'e.apartment_id', '', '8b67f83190e67736cdb7130509c59a47', 'a3157c3b1173749dba308218d72487e2'),
  ('biz_record_budget_reconciliation(uuid,date)', 'b.apartment_id', '', 'cf7c437b2991e3108bb1af1f8088a229', 'ceda8d4908296c8f6c30314bcfb33a40'),
  ('biz_refund_deposit(uuid,text,date,numeric,text,text,text,text)', 'd.apartment_id', '', 'a4f7a2f16bd9a033522c2b2bea871255', '677b3942b2da47225155172cab06baa5'),
  ('biz_reject_expense(uuid,text)', 'e.apartment_id', '', '403c04867b99c774874f40e8830ba719', '7353d963b1fb1d6e779b246184a19614'),
  ('biz_release_prepaid(uuid,text,date,numeric)', 'e.apartment_id', '', 'b4d4fd58420ea1c770643161c8ddb40f', '1b81e4ed699a779a72760f24fa2bf6fc'),
  ('biz_release_transferred_advance(uuid,text)', 't.apartment_id', '', 'd5bce6e6e77f728c319a5d979072429e', '907c6ce47136c312c89a17edf3ebad27'),
  ('biz_remove_expense_document(uuid,text)', 'd.apartment_id', '', 'e514a850c368e1468dc63be75f55b7a3', '6507ccfaa099fdecac9129d0673c0ecc'),
  ('biz_remove_money_document(uuid,text)', 'd.apartment_id', '', '69e7c264ce2dcfa7a1e2d8f6caf1ac3a', '6255afc45c9d169ad57982a5b4a42c36'),
  ('biz_remove_period_charge(uuid)', 'c.apartment_id', '', '3b3eeec9fe86918b12cf645fda9d9ff1', '435a00b98328819e3ef289e6bcf527ed'),
  ('biz_remove_role(uuid,text,date)', 'm.apartment_id', '', 'a2e1e5e8eb72c07f31a3b1ac7ce64dcb', 'c13bd4bfb53a625d4bb1aa4667536565'),
  ('biz_reschedule_recovery(uuid,jsonb,text)', 's.apartment_id', '', '597191259da7e354ab269e315bd60a1b', '47007b297ca58f516b5a4446a5c49730'),
  ('biz_resolve_bill_dispute(uuid,text)', 'd.apartment_id', '', '10b8fb76de98b7a4b1f4bec6816c1f0d', '181f65c42683ee3d05f603f69b37636c'),
  ('biz_return_expense(uuid,text)', 'e.apartment_id', '', 'fc673690de255fee856953fa788aa606', '4c3fa9a883ed73b416dd0de2e454f1e8'),
  ('biz_reverse_advance_transfer(uuid,text,date)', 't.apartment_id', '', '33144b45a1222e55eaff72196489b936', '2ba8588739efd404ace7211c5b90f735'),
  ('biz_reverse_expense_payment(uuid,text,text,date)', 'p.apartment_id', '', '4280911516cf8ef28b7e34b9625ca9ba', '108486a780f457364a019ef7cf530f98'),
  ('biz_reverse_late_charge(uuid,numeric,text,text)', 'c.apartment_id', '', 'db5bb5cd06dbe8d8d9ddbd4603198a76', '3bbfcbc143fe6f73efdcd93b10955803'),
  ('biz_reverse_money_entry(uuid,text,date)', 'm.apartment_id', '', '8bcee8b4ac29758078978d11308ecf27', 'df24968f98dfbe8ca8bd606aec306841'),
  ('biz_reverse_resident_payment(uuid,text,text,date)', 'p.apartment_id', '', 'de0aa18613309098bfcc69844b8627d2', '3a2877424e715caebe624c047aa2a41c'),
  ('biz_review_duplicate(uuid,text,text)', 'e.apartment_id', '', '041b8dca8c8c982cc167f89b37f6f72c', 'd0f44b6862fa9e929c3dac344f513867'),
  ('biz_set_adjustment_exclusion(uuid,boolean,text)', 'v_apt', '', '3dfcfc56f377c86283b8ab547ec343ca', 'fd8479cb6bdefb30947ed05a3beb8cf1'),
  ('biz_set_consumption(uuid,uuid,numeric)', 'per.apartment_id', '', '0947f40df12d3ff88b21bcf07ee0a669', '3fb337520111a1393fe76f2e10ddfea7'),
  ('biz_set_deposit_purpose_active(uuid,boolean)', 'x.apartment_id', '', 'ac9e167321c6c1936ec6626e212b6657', '7abd6c729270db3c5624c9256ca5a441'),
  ('biz_set_expense_responsibility(uuid,text,uuid[],uuid[],text)', 'e.apartment_id', '', 'e2fe31614cc61ce68a73946b45365430', 'd9217669205b926042736b055daeaeac'),
  ('biz_set_facility_active(uuid,boolean)', 'f.apartment_id', '', 'c06308af75c2f80f601930b757129294', '3d83ef88b8d3245d15985292596e3729'),
  ('biz_set_income_category_active(uuid,boolean)', 'x.apartment_id', '', '6c5bec63e03b8ec147456f92a6be2e83', 'f1248c542427f797bccdd3c681d315a9'),
  ('biz_set_period_charge(uuid,text,text,numeric,jsonb)', 'per.apartment_id', '', '20843dea646afd00cf96b13f0d0b900e', 'c7908347d35d316bc024751951e2916d'),
  ('biz_set_period_status(uuid,text)', 'per.apartment_id', '', 'f871814dbdc4fcb6a5b62b815dc68d23', '2b0cb5ad405cf016fdb25079e1782f72'),
  ('biz_set_reimbursement_mode(uuid,text,text)', 'e.apartment_id', '', '9fb8c5b4ec430a261204fe0437b5655e', '25d82e5b79ded140447ca42e4322aba0'),
  ('biz_set_responsible(uuid,uuid,text,date)', 'v_apt', '', '7161043d1c757a2f95e5fa411b731f56', '0125c0c757abad99560bab4e117d697b'),
  ('biz_set_water_billing_month(uuid,date)', 'per.apartment_id', '', 'f7ac8d0bb16371b8ed76c280dee504a0', '28e2ff66422bbce48c678a3482b5fdbf'),
  ('biz_submit_expense(uuid)', 'e.apartment_id', 'e.created_by', '0b3e4d4beb88ca8b8f476ff50acfa462', '42f1195fed353266196ace7ff7ec611e'),
  ('biz_transition_flat(uuid,uuid,uuid,text,text,date)', 'v_apt', '', '14276e4a7e9efa9804925cdd30bb1b2e', '6cfdb21b7126e2397c7e9ab5b06f2380'),
  ('biz_update_expense_claim(uuid,numeric,date,text,text,text,uuid)', 'e.apartment_id', 'e.created_by', 'e04ac88e5f836fd3ef4d251c9e654d37', '37e3cfce69ecf71ae68c2c2c206d8b7f'),
  ('biz_utility_fault_apply_estimate(uuid,date)', 'f.apartment_id', '', 'd368d21d0f88d9f8e0cb1ebf8f145d05', '0aef1d5ded598a735e111615d3861266'),
  ('biz_utility_fault_close(uuid,text)', 'f.apartment_id', '', '81228e829500e170d2e28e6b94d15ccb', '90a1513dddbefb10d13414af8c61f448'),
  ('biz_utility_fault_confirm(uuid,numeric,text)', 'f.apartment_id', '', '061b41742acdb95efae7637c0886aa1e', 'ffcc78f055dc0b6988457e4e07ce3ead'),
  ('biz_utility_fault_replace(uuid,text,date,numeric,numeric,text)', 'f.apartment_id', '', '6b0227edee59268c554c47894c397885', 'eae9f348201fca8d7d48c4009a075cae'),
  ('biz_utility_fault_report(uuid,date,text,date)', 'm.apartment_id', '', 'acbaf349c74ac5b4a9b5584e1ec29491', '3bc2750484c4a794476a7eb416f0c2d1'),
  ('biz_void_expense(uuid,text,date)', 'e.apartment_id', '', 'fe47462f7e23e3d096c895e1d201cb5f', '002b96c18bd6cc9300f6b0675277ae92'),
  ('biz_waive_late_charge(uuid,numeric,text,text)', 'c.apartment_id', '', '729231442076d98fcd2b182cb0b21b3e', 'e4c645e4a204c287bf965974f7a15a2f'),
  ('biz_water_cancel_gap_carry(uuid,text)', 'g.apartment_id', '', '7de0de5352befcc018fc9964bf288e64', 'aea6b200ec8e2913f07dfde78ec91c4e'),
  ('biz_water_decide_gap_carry(uuid,boolean,text)', 'g.apartment_id', '', 'a13f846615965585d90da97e70638211', '50c10aaca9f5a031f27de0d094d0f58c'),
  ('biz_water_enter_reading(uuid,date,numeric,date,numeric,boolean,text)', 'm.apartment_id', '', 'd59495d7b6507264a89a628f65b8bf41', '77df3ebe1e98b8406940961883689ddc'),
  ('biz_water_link_expense(uuid,date)', 'e.apartment_id', '', '1dc991bedaf981d6bb63c88e4dc19002', '2c63a2ababf9f7586cd33fd56b99d7dd'),
  ('biz_water_prepare_period(uuid)', 'per.apartment_id', '', 'f831218c9a600434e7bf1225004ce3f0', '5f29984abd481532cda5140a1ca560c9'),
  ('biz_water_preview_period(uuid)', 'per.apartment_id', '', '81a3fbf26494b785e57d43861070fc0f', '988c62d1575f7a63fba24754ba84f120'),
  ('biz_water_replace_meter(uuid,text,date,numeric,numeric,text,numeric)', 'm.apartment_id', '', '0bb3907664990b1a8adf4d827576d257', '6dd3245de63c24bde786b559bffa2286'),
  ('biz_withdraw_change(uuid,text)', 'q.apartment_id', 'q.proposed_by', '375cdf79502f32e158e938995d855998', '7b585f601633f56b62c275be7b2920eb'),
  ('biz_withdraw_governance_recovery(uuid,text)', 'q.apartment_id', 'q.requested_by', '3dd59e4b69c0231313d49cf9da4cd772', '0dc1b274e5d36c75d3a1aa95bbb4e993'),
  ('fnd_lock_period(uuid)', 'p.apartment_id', '', 'a7216f160058e88e9ce724b720f41537', '52409b1a9bb45ecad8d7c73e94136985'),
  ('fnd_revoke_invitation(uuid)', 'i.apartment_id', '', 'bbf9d0f8ca378ab5f3c303114270eac7', '965f201645e6ea4dd159ba2141fd9b3f'),
  ('fnd_revoke_membership(uuid,text)', 'm.apartment_id', '', '0ce0d553c69d5b581bb7924ad2a5c6be', '257ed4c23ac47c63a67a8031ab86ebae')),
adv(payment_id, amount) as (
  select p.id, l.amount from public.biz_resident_payments p join public.fnd_ledger_entries l on l.txn_id = p.txn_id and l.side = 'credit' join public.fnd_ledger_accounts c on c.id = l.account_id and c.code = 'RESIDENT_ADVANCE'
  union all select m.payment_id, l.amount from public.biz_payment_remainders m join public.fnd_ledger_entries l on l.txn_id = m.txn_id and l.side = 'credit' join public.fnd_ledger_accounts c on c.id = l.account_id and c.code = 'RESIDENT_ADVANCE' where m.kind = 'to_advance'
  union all select t.source_id, case l.side when 'credit' then l.amount else -l.amount end from public.fnd_ledger_transactions t join public.fnd_ledger_entries l on l.txn_id = t.id join public.fnd_ledger_accounts c on c.id = l.account_id and c.code = 'RESIDENT_ADVANCE' where t.source_type = 'payment_reallocation'),
tot as (select p.id, p.amount, p.method, coalesce((select sum(amount) from public.biz_payment_allocations a where a.payment_id = p.id), 0)
       + coalesce((select sum(case kind when 'allocate' then amount else -amount end) from public.biz_allocation_events a where a.payment_id = p.id), 0) + coalesce((select sum(case kind when 'allocate' then amount else -amount end) from public.biz_adjustment_allocations a where a.payment_id = p.id), 0)
       + coalesce((select sum(amount) from public.biz_late_charge_allocations a where a.payment_id = p.id), 0) + coalesce((select sum(case kind when 'hold' then amount else -amount end) from public.biz_payment_remainders a where a.payment_id = p.id), 0)
       + coalesce((select sum(amount) from adv a where a.payment_id = p.id), 0) as listed from public.biz_resident_payments p),
checks(seq, name, status, detail) as (
  select 10, 'the payment list names what was kept as an advance, from the ledger', case when pg_get_viewdef('public.biz_v_payment_settlements'::regclass) like '%RESIDENT_ADVANCE%' and pg_get_viewdef('public.biz_v_payment_settlements'::regclass) like '%payment_reallocation%' then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'its columns are unchanged and it is still a barrier view', case when (select string_agg(attname, ',' order by attnum) from pg_attribute where attrelid = 'public.biz_v_payment_settlements'::regclass and attnum > 0 and not attisdropped)
      = 'payment_id,apartment_id,flat_id,flat_no,paid_date,payment_amount,payment_status,receipt_no,target_kind,target_id,amount,mode,batch_key,at,target_month,target_outstanding_now'
    and (select reloptions::text from pg_class where oid = 'public.biz_v_payment_settlements'::regclass) like '%security_barrier=true%' then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'it is readable by signed-in people only and writable by nobody; it still shows a resident only the own flat', case when has_table_privilege('authenticated', 'public.biz_v_payment_settlements', 'SELECT') and not has_table_privilege('anon', 'public.biz_v_payment_settlements', 'SELECT')
    and not has_table_privilege('authenticated', 'public.biz_v_payment_settlements', 'INSERT') and not has_table_privilege('authenticated', 'public.biz_v_payment_settlements', 'UPDATE') and not has_table_privilege('authenticated', 'public.biz_v_payment_settlements', 'DELETE')
    and pg_get_viewdef('public.biz_v_payment_settlements'::regclass) like '%fnd_is_manager(rp.apartment_id)%' and pg_get_viewdef('public.biz_v_payment_settlements'::regclass) like '%fnd_my_flat_ids(rp.apartment_id)%' then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'informational: payments / payments whose parts do not add up to the payment (expected 0; any is listed for a manual look, nothing is worked out for it)', 'INFO',
    (select count(*) || ' / ' || count(*) filter (where listed <> amount) || coalesce(': ' || string_agg(id::text, ', ') filter (where listed <> amount), '') from tot)
  union all
  select 50, 'the 125 functions are exactly the reviewed results, each with the one added line', case when (select count(*) from fx join pg_proc p on p.oid = to_regprocedure('public.' || fx.sig) where md5(p.prosrc) = fx.body_md5 and p.prosecdef) = 125 then 'PASS' else 'FAIL' end,
    coalesce((select string_agg(fx.sig, ', ') from fx left join pg_proc p on p.oid = to_regprocedure('public.' || fx.sig) where p.oid is null or md5(p.prosrc) <> fx.body_md5 or not p.prosecdef), '')
  union all
  select 60, 'signed-in people may still call the client functions among them and not the internal one; anonymous visitors may call none', case when not exists (select 1 from fx where (has_function_privilege('authenticated', 'public.' || fx.sig, 'EXECUTE') = (fx.sig like 'biz\_i\_%')) or has_function_privilege('anon', 'public.' || fx.sig, 'EXECUTE')) then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'the helper is internal and answers "not found"', case when not has_function_privilege('authenticated', 'public.fnd_i_known(uuid)', 'EXECUTE') and not has_function_privilege('anon', 'public.fnd_i_known(uuid)', 'EXECUTE')
    and (select prosrc from pg_proc where oid = 'public.fnd_i_known(uuid)'::regprocedure) like '%raise exception ''not found'' using errcode = ''PT404''%' then 'PASS' else 'FAIL' end, ''
  union all
  select 80, 'living_apartment_has_members gives an unknown id the same answer as an apartment with members', case when public.living_apartment_has_members('00000000-0000-4000-8000-00000000dead') then 'PASS' else 'FAIL' end, ''
)
select 0 as seq, 'OVERALL: payment lines and existence answers post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
