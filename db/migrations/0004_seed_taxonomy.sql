-- Reference data. Codes are stable identifiers used in URLs, filters and rules; labels may change.
insert into public.discipline(code, label, sort) values
 ('general','Open to all disciplines',1), ('medicine_health','Medicine and health',10), ('law','Law and legal studies',20),
 ('engineering','Engineering',30), ('computing','Software and computing',40), ('ai_data','AI and data science',50),
 ('web3','Web3 and blockchain',60), ('business','Business, finance and entrepreneurship',70),
 ('agriculture','Agriculture and food',80), ('sciences','Natural sciences',90), ('environment','Environment and climate',100),
 ('education','Education',110), ('social_sciences','Social sciences and policy',120), ('arts_design','Arts, design and media',130),
 ('humanities','Humanities and languages',140), ('development','Social impact and development',150),
 ('vocational','Vocational trades and artisans',160)
on conflict (code) do update set label = excluded.label, sort = excluded.sort;

insert into public.opp_type(code, label, sort) values
 ('scholarship','Scholarship',10), ('fellowship','Fellowship',20), ('internship','Internship',30),
 ('siwes','SIWES / industrial training',35), ('graduate_programme','Graduate programme',40), ('job','Job',50),
 ('grant','Grant',60), ('competition','Competition',70), ('hackathon','Hackathon',80), ('conference','Conference',90),
 ('training','Training',100), ('bootcamp','Bootcamp',110), ('award','Award',120), ('exchange','Exchange programme',130),
 ('research','Research position',140), ('accelerator','Accelerator / incubator',150), ('volunteer','Volunteering',160),
 ('other','Other',999)
on conflict (code) do update set label = excluded.label, sort = excluded.sort;

insert into public.study_level(code, label, sort) values
 ('secondary','Secondary school',10), ('pre_university','Awaiting university admission',15),
 ('100L','100 level',20), ('200L','200 level',30), ('300L','300 level',40), ('400L','400 level',50),
 ('500L','500 level',60), ('600L','600 level',70), ('final_year','Final year',75), ('graduate','Graduate',80),
 ('nysc','NYSC corps member',85), ('masters','Master''s',90), ('phd','PhD',100), ('postdoc','Postdoctoral',110),
 ('early_career','Early-career professional',120), ('professional','Experienced professional',130), ('any','Any level',999)
on conflict (code) do update set label = excluded.label, sort = excluded.sort;

-- ISO 3166-2:NG subdivision codes (without the 'NG-' prefix) and geopolitical zones
insert into public.ng_state(code, name, zone) values
 ('AB','Abia','South East'), ('AD','Adamawa','North East'), ('AK','Akwa Ibom','South South'), ('AN','Anambra','South East'),
 ('BA','Bauchi','North East'), ('BY','Bayelsa','South South'), ('BE','Benue','North Central'), ('BO','Borno','North East'),
 ('CR','Cross River','South South'), ('DE','Delta','South South'), ('EB','Ebonyi','South East'), ('ED','Edo','South South'),
 ('EK','Ekiti','South West'), ('EN','Enugu','South East'), ('FC','Federal Capital Territory','North Central'),
 ('GO','Gombe','North East'), ('IM','Imo','South East'), ('JI','Jigawa','North West'), ('KD','Kaduna','North West'),
 ('KN','Kano','North West'), ('KT','Katsina','North West'), ('KE','Kebbi','North West'), ('KO','Kogi','North Central'),
 ('KW','Kwara','North Central'), ('LA','Lagos','South West'), ('NA','Nasarawa','North Central'), ('NI','Niger','North Central'),
 ('OG','Ogun','South West'), ('ON','Ondo','South West'), ('OS','Osun','South West'), ('OY','Oyo','South West'),
 ('PL','Plateau','North Central'), ('RI','Rivers','South South'), ('SO','Sokoto','North West'), ('TA','Taraba','North East'),
 ('YO','Yobe','North East'), ('ZA','Zamfara','North West')
on conflict (code) do update set name = excluded.name, zone = excluded.zone;
