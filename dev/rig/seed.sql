-- Made-up orders, one per courier situation. Courier wording is real (names and numbers are not).
insert into rtos (id, courier, carrier_name, forward_awb, order_no, order_name, order_value, stage, payment_mode, courier_status, rto_delivered_at, scanned_at, last_movement_at) values
 ('00000000-0000-0000-0000-0000000000a1','shiprocket','Delhivery','100000000000001','9001A','#Dropy-9001A',1999,'claim','prepaid','rto_delivered', now()-interval '3 days', now()-interval '3 days', now()-interval '3 days'),
 ('00000000-0000-0000-0000-0000000000a2','velocity','DTDC','7D100000002','9002','#Dropy-9002',2499,'claim','cod',null, null, null, now()-interval '70 days'),
 ('00000000-0000-0000-0000-0000000000a3','shiprocket','Xpressbees','100000000000003','9003B','#Dropy-9003B',1529,'claim','prepaid','rto_delivered', now()-interval '12 days', now()-interval '12 days', now()-interval '12 days'),
 ('00000000-0000-0000-0000-0000000000a4','shiprocket','Delhivery','100000000000004','9004C','#Dropy-9004C',1299,'claim','prepaid','rto_delivered', now()-interval '20 days', now()-interval '20 days', now()-interval '20 days'),
 ('00000000-0000-0000-0000-0000000000a5','velocity','Delhivery','100000000000005','9005','#Dropy-9005',1800,'claim','cod',null, null, null, now()-interval '62 days'),
 ('00000000-0000-0000-0000-0000000000a6','shiprocket','Delhivery','100000000000006','9006D','#Dropy-9006D',2100,'claim','prepaid','rto_delivered', now()-interval '4 days', now()-interval '4 days', now()-interval '4 days'),
 ('00000000-0000-0000-0000-0000000000a7','shiprocket','Delhivery','100000000000007','9007E','#Dropy-9007E',1999,'awaiting_receipt','prepaid','rto_delivered', now()-interval '1 day', null, now()-interval '1 day'),
 -- 9008 and 9010: Velocity paid them as lost, so no page may ask to raise them again · 9009: its claim was withdrawn, so it may be raised
 ('00000000-0000-0000-0000-0000000000a8','velocity','DTDC','7D100000008','9008','#Dropy-9008',2968,'in_flight','prepaid','rto_initiated', null, null, now()-interval '65 days'),
 ('00000000-0000-0000-0000-0000000000a9','velocity','DTDC','7D100000009','9009','#Dropy-9009',1200,'in_flight','prepaid','rto_initiated', null, null, now()-interval '30 days'),
 ('00000000-0000-0000-0000-0000000000b0','velocity','DTDC','7D100000010','9010','#Dropy-9010',1400,'awaiting_receipt','prepaid','rto_delivered', now()-interval '9 days', null, now()-interval '9 days');
insert into claims (id, rto_id, courier, channel, reason, status, claimed_amount, raised_at, ticket_ref, follow_ups, last_follow_up_at, next_follow_up_at, description) values
 ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a1','shiprocket','support_ticket','wrong_product','raised',1999, now()-interval '2 days','#90000001',0,null,now()+interval '1 day','Packing video: https://drive.google.com/file/d/PACK9001/view Item: Test Moisturising Cream 454g'),
 ('00000000-0000-0000-0000-0000000000c2','00000000-0000-0000-0000-0000000000a2','velocity','support_ticket','lost','escalated',2499, now()-interval '40 days','#900002',2,now()-interval '3 days',now()-interval '1 hour', null),
 ('00000000-0000-0000-0000-0000000000c3','00000000-0000-0000-0000-0000000000a3','shiprocket','support_ticket','wrong_product','raised',1529, now()-interval '12 days'+interval '46 hours','#90000003',0,null,now()+interval '1 day', null),
 ('00000000-0000-0000-0000-0000000000c4','00000000-0000-0000-0000-0000000000a4','shiprocket','support_ticket','wrong_product','raised',1299, now()-interval '19 days','#90000004',1,null,now()+interval '1 day', null),
 ('00000000-0000-0000-0000-0000000000c5','00000000-0000-0000-0000-0000000000a5','velocity','support_ticket','lost','escalated',1800, now()-interval '40 days','#900005',2,now()-interval '2.5 days',now()-interval '2 hours', null),
 ('00000000-0000-0000-0000-0000000000c6','00000000-0000-0000-0000-0000000000a6','shiprocket','support_ticket','wrong_product','escalated',2100, now()-interval '3 days','#90000006',1,null,now()+interval '1 day', null);
insert into claims (id, rto_id, courier, channel, reason, status, claimed_amount, raised_at, ticket_ref) values
 ('00000000-0000-0000-0000-0000000000c8','00000000-0000-0000-0000-0000000000a8','velocity','support_ticket','lost','raised',2968, now()-interval '40 days','#900008'),
 ('00000000-0000-0000-0000-0000000000c9','00000000-0000-0000-0000-0000000000a9','velocity','support_ticket','lost','raised',1200, now()-interval '25 days','#900009'),
 ('00000000-0000-0000-0000-0000000000d0','00000000-0000-0000-0000-0000000000b0','velocity','support_ticket','lost','raised',1400, now()-interval '40 days','#900010');
insert into credits (id, source, external_ref, row_hash, credit_date, amount) values
 ('00000000-0000-0000-0000-0000000000e1','velocity_passbook','CN/9999/1','rig-cn-1', current_date-20, 3900);
insert into credit_allocations (credit_id, claim_id, amount) values
 ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000c8',2500), ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000d0',1400);
update claims set status = 'closed', close_result = 'credited_full', closed_at = now()-interval '20 days' where ticket_ref in ('#900008','#900010');
update claims set status = 'closed', close_result = 'withdrawn', closed_at = now()-interval '20 days' where ticket_ref = '#900009';
insert into rto_media (rto_id, kind, drive_file_id, uploaded_at) values
 ('00000000-0000-0000-0000-0000000000a1','unboxing_video','VID9001',now()-interval '3 days'), ('00000000-0000-0000-0000-0000000000a1','collage','COL9001',now()-interval '3 days'),
 ('00000000-0000-0000-0000-0000000000a3','unboxing_video','VID9003',now()-interval '11 days'),
 ('00000000-0000-0000-0000-0000000000a4','unboxing_video','VID9004',now()-interval '19 days'), ('00000000-0000-0000-0000-0000000000a4','collage','COL9004',now()-interval '19 days'),
 ('00000000-0000-0000-0000-0000000000a6','unboxing_video','VID9006',now()-interval '3 days'), ('00000000-0000-0000-0000-0000000000a6','collage','COL9006',now()-interval '3 days');
insert into ticket_mail (gmail_id, thread_id, courier, ticket_no, direction, sender, subject, received_at, body, kind, awb_rows) values
 -- 9001A: asks for proof and about POD remarks → one question for JD, then a draft
 ('g1-out','t1','shiprocket','90000001','out','Dropy','Wrong product in RTO - AWB 100000000000001', now()-interval '2 days','Hi Team, wrong product received in RTO for AWB 100000000000001.','ours','[]'),
 ('g1-in','t1','shiprocket','90000001','in','support@shiprocket.com','Re: Ticket 90000001', now()-interval '20 hours', E'Dear Seller,\nTo take this forward please share:\n1) Unboxing video of the RTO parcel\n2) Were any negative remarks mentioned on the POD while accepting the RTO?\n3) Images of the shipping label\nRegards, Shiprocket','needs_reply','[]'),
 -- 9002: silent since our last mail, no scan for 70 days → follow-up asking to close in our favour
 ('g2-in','t2','velocity','900002','in','support.shipping@velocity.in','Re: [#900002] Lost shipment', now()-interval '6 days','Your concern is under investigation with the courier partner.','in_progress','[]'),
 ('g2-out','t2','velocity','900002','out','Dropy','Re: [#900002] Lost shipment', now()-interval '3 days','Hi Team, any update on AWB 7D100000002?','ours','[]'),
 -- 9003B: "raised late", but DRC has 46 h → push-back
 ('g3-out','t3','shiprocket','90000003','out','Dropy','Wrong product in RTO - AWB 100000000000003', now()-interval '10 days','Hi Team, raising a claim for AWB 100000000000003.','ours','[]'),
 ('g3-in','t3','shiprocket','90000003','in','support@shiprocket.com','Re: Ticket 90000003', now()-interval '5 hours', E'Dear Seller,\n\nUpon reviewing the case, we found that the concern was reported beyond the\nprescribed timeline. Disputes must be raised within 48-72 hours.','rejected','[]'),
 -- 9004C: ticket closed, wants a new one → new email
 ('g4-out','t4','shiprocket','90000004','out','Dropy','Wrong product in RTO - AWB 100000000000004', now()-interval '18 days','Hi Team, claim for AWB 100000000000004.','ours','[]'),
 ('g4-in','t4','shiprocket','90000004','in','support@shiprocket.com','Re: Ticket 90000004', now()-interval '2 hours', E'Dear Seller,\nThis ticket was previously resolved and closed. Kindly create a new ticket for the same concern.\nRegards','needs_reply','[]'),
 -- 9005: Velocity answered under a new ticket no. in the same thread → counts for 900005, no follow-up drafted
 ('g5-out','t5','velocity','900005','out','Dropy','Re: Return not delivered', now()-interval '2.5 days','Hi Team, ticket #900005, AWB 100000000000005.','ours','[]'),
 ('g5-in','t5','velocity','900105','in','support.shipping@velocity.in','Re: [#900105] Re: Return not delivered', now()-interval '2.2 days','AWB: 100000000000005 – the shipment has completed its 60-day lifecycle. Hence, the case has been closed as per the shipment lifecycle policy.','update','[{"awb":"100000000000005","status":"closed as per the shipment lifecycle policy","tone":"ok"}]'),
 -- 9006D: "still not visible" a second time → JD replies himself, nothing drafted
 ('g6-in','t6','shiprocket','90000006','in','support@shiprocket.com','DISPUTE - AWB 100000000000006', now()-interval '3.5 days','We have reviewed the unboxing video; however, the AWB number is not clearly visible in the video. Kindly share clear images.','needs_reply','[]'),
 ('g6-out','t6','shiprocket','90000006','out','Dropy','Re: DISPUTE - AWB 100000000000006', now()-interval '2.6 days','Hi Team, photos: https://drive.google.com/file/d/COL9006/view','ours','[]'),
 ('g6-in2','t6','shiprocket','90000006','in','support@shiprocket.com','DISPUTE - AWB 100000000000006', now()-interval '6 hours','Upon reviewing the shared image, we noticed that the AWB number of the RTO shipment is still not clearly visible. We request you to kindly reshare a clear image.','needs_reply','[]');
-- 9011: a Velocity wrong-product draft with a 56 MB packing video (files.mjs): the claim files, their sizes and a small copy
insert into rtos (id, courier, carrier_name, forward_awb, order_no, order_name, order_value, stage, payment_mode, courier_status, rto_delivered_at, scanned_at, last_movement_at) values
 ('00000000-0000-0000-0000-0000000000b1','velocity','DTDC','7D100000011','9011','#Dropy-9011',1499,'claim','cod','rto_delivered', now()-interval '5 hours', now()-interval '3 hours', now()-interval '5 hours');
insert into claims (id, rto_id, courier, channel, reason, status, claimed_amount, description) values
 ('00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000b1','velocity','panel_dispute','wrong_product','draft',1499,'RTO for order #Dropy-9011: a different product inside.');
insert into rto_media (rto_id, kind, drive_file_id, mime_type, size_bytes, uploaded_at) values
 ('00000000-0000-0000-0000-0000000000b1','unboxing_video','UNBOXVIDEO9011','video/mp4',8300000,now()-interval '3 hours'),
 ('00000000-0000-0000-0000-0000000000b1','collage','COLLAGE9011',null,null,now()-interval '3 hours');
